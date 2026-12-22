// /api/greige — Greige module (Register, New Entry, Lot Details, Recheck,
// Orders without Greige lot). Section 50 (dyeflow-section50-greige.sql):
// financial year on entries / lots, one lot number per year, one challan per
// party per year, who did each step, report notes.
//
// GET                 entries (+ lots, due times of the three steps)
// GET ?type=lots      lots (+ entry party / challan / year)
// GET ?type=stock     lots + what orders took + what is left (lib/greigeMatch.ts)
// GET ?type=report    orders without a Greige lot (open / closed by hand / matched later)
import { NextRequest, NextResponse } from 'next/server'
import { guard, hasPage } from '@/lib/access'
import { rpc } from '@/lib/rpc'
import { dbSelect, dbSelectAll, dbInsert, dbUpdate, dbDelete, dbUpsert, auditLog } from '@/lib/supabase'
import { loadHolidaySet } from '@/lib/holidays'
import { visibleOrderIds } from '@/lib/scopeServer'
import { addHoursSkipping, finYearOf, lotKey, normParty, ymdIST } from '@/lib/greigeMatch'
import { loadGreigeMatch, loadGreigeSettings, stockRows, reportRows, NEED_SQL_50, missing50 } from '@/lib/greigeServer'

const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
const dbFail = (error: string) => {
  if (missing50(error)) return fail(NEED_SQL_50, 409)
  if (/greige_entries_challan_year/.test(error)) return fail('This party already has this challan no. in this financial year.', 409)
  if (/greige_lots_year_key/.test(error)) return fail('This lot no. is already used by another Greige entry in this financial year.', 409)
  return fail(error, 500)
}
const ENTRY_COLS = 'id,party,challan_no,no_of_taka,qty,kg,article,blend,notes,received_date,fin_year,linked_order_id,' +
  'lot_done_at,erp_done_at,sikka_done_at,lot_done_by,erp_done_by,sikka_done_by,created_by,updated_by,created_at,updated_at,orders(order_number)'
const ENTRY_COLS_OLD = 'id,party,challan_no,no_of_taka,qty,kg,article,blend,linked_order_id,lot_done_at,erp_done_at,sikka_done_at,created_at,updated_at,orders(order_number)'

export async function GET(req: NextRequest) {
  const g = await guard(req, 'greige', 'GET'); if (g.deny) return g.deny
  const { searchParams } = new URL(req.url)
  const id = searchParams.get('id')
  const type = searchParams.get('type')   // entries | lots | stock | report

  if (type === 'stock' || type === 'report') {
    const visible = await visibleOrderIds(g.user?.scope || null)
    const w = await loadGreigeMatch(visible)
    if (!w.ok) return w.setup ? NextResponse.json({ ok: true, data: [], setup: w.error }) : fail(w.error, 500)
    if (type === 'stock') {
      // waiting / failed Greige rechecks asked by a supervisor → the lot of that order shows Recheck
      const { data: rc } = await dbSelect<any>('order_rechecks', { kind: 'eq.greige', status: 'in.(open,fail)', limit: '3000' }, 'order_id,status,reason,result')
      const rechecks = new Map((rc || []).map((r: any) => [String(r.order_id), { status: r.status, reason: r.reason, result: r.result }]))
      return NextResponse.json({ ok: true, data: stockRows(w.lots, w.use, w.byOrder, rechecks) })
    }
    return NextResponse.json({ ok: true, data: reportRows(w.orders, w.byOrder, w.notes, w.settings.checkFrom), checkFrom: w.settings.checkFrom })
  }

  if (type === 'lots') {
    const query: Record<string, string> = { order: 'created_at.asc,id.asc' }
    if (id) query['entry_id'] = `eq.${id}`
    const { data, error } = await dbSelectAll<any>('greige_lots', query)
    if (error) return fail(error, 500)
    return NextResponse.json({ ok: true, data })
  }

  // entries (default) — with their lots and when each step is due (Sundays / holidays not counted)
  let setup = ''
  let r = await dbSelectAll<any>('greige_entries', { order: 'created_at.desc,id.asc' }, ENTRY_COLS)
  if (r.error && missing50(r.error)) { setup = NEED_SQL_50; r = await dbSelectAll<any>('greige_entries', { order: 'created_at.desc,id.asc' }, ENTRY_COLS_OLD) }
  if (r.error) return fail(r.error, 500)
  const [{ data: lots }, st, off] = await Promise.all([
    dbSelectAll<any>('greige_lots', { order: 'created_at.asc,id.asc' }, setup ? 'id,entry_id,lot_number,taka,kg,qty,status' : 'id,entry_id,lot_number,lot_key,fin_year,taka,kg,qty,status'),
    loadGreigeSettings(),
    loadHolidaySet(null),
  ])
  const lotsOf = new Map<string, any[]>()
  for (const l of lots || []) { if (!lotsOf.has(l.entry_id)) lotsOf.set(l.entry_id, []); lotsOf.get(l.entry_id)!.push(l) }
  const due = (from: any, h: number) => { const t = addHoursSkipping(from, h, off); return isFinite(t) ? new Date(t).toISOString() : null }
  const data = (r.data || []).map((e: any) => ({
    ...e, fin_year: e.fin_year || finYearOf(e.received_date || e.created_at), linked_order_no: e.orders?.order_number || '',
    lots: lotsOf.get(e.id) || [],
    lot_due: due(e.created_at, st.lotHours), erp_due: due(e.created_at, st.erpHours), sikka_due: due(e.created_at, st.sikkaHours),
  }))
  return NextResponse.json({ ok: true, data, hours: { lot: st.lotHours, erp: st.erpHours, sikka: st.sikkaHours }, setup: setup || undefined })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { action, id, ...payload } = body || {}
  const g = await guard(req, 'greige', action); if (g.deny) return g.deny
  const who = g.user?.username || null
  const now = new Date().toISOString()
  const txt = (v: any, n = 200) => { const s = String(v ?? '').trim().slice(0, n); return s || null }
  const num = (v: any) => { if (v === null || v === undefined || String(v).trim() === '') return null; const n = parseFloat(v); return isFinite(n) ? n : NaN }
  const log = (entityId: string, field: string, note: string) =>
    auditLog({ username: who || undefined, action: 'edit', entity_type: 'greige', entity_id: entityId, field, note }).catch(() => {})

  // ── the entry form (New Entry / Edit) ─────────────────────────────────────
  const entryFields = async (p: any, selfId: string | null): Promise<{ err?: string; row?: any }> => {
    const party = txt(p.party), challan = txt(p.challan ?? p.challan_no, 80)
    const taka = parseInt(p.taka ?? p.no_of_taka, 10)
    const kg = num(p.kg), qty = num(p.qty)
    if (!party || !challan || !(taka > 0)) return { err: 'Party Name, Challan No. and No. of Taka are required.' }
    if (Number.isNaN(kg) || Number.isNaN(qty) || (kg !== null && kg < 0) || (qty !== null && qty < 0)) return { err: 'Qty must be a number.' }
    if (!(kg && kg > 0) && !(qty && qty > 0)) return { err: 'Enter either Qty (Kg) or Qty (Meter) — at least one is required.' }
    const received = /^\d{4}-\d{2}-\d{2}$/.test(String(p.received_date || '')) ? String(p.received_date) : ymdIST(new Date())
    if (received > ymdIST(new Date())) return { err: 'Received date can\'t be in the future.' }
    // one challan per party per financial year
    const fy = finYearOf(received)
    const { data: same, error } = await dbSelect<any>('greige_entries', { fin_year: `eq.${fy}`, limit: '5000' }, 'id,party,challan_no')
    if (error && !missing50(error)) return { err: error }
    const dup = (same || []).find((x: any) => x.id !== selfId && normParty(x.party) === normParty(party) && normParty(x.challan_no) === normParty(challan))
    if (dup) return { err: `${party} already has challan ${challan} in ${fy}.` }
    return { row: { party, challan_no: challan, no_of_taka: taka, kg, qty, article: txt(p.article), blend: txt(p.blend),
      notes: txt(p.notes, 500), received_date: received, linked_order_id: txt(p.linkedOrderId ?? p.linked_order_id, 40) } }
  }

  if (action === 'create_entry') {
    const f = await entryFields(payload, null)
    if (f.err) return fail(f.err)
    const { data, error } = await dbInsert<any>('greige_entries', { ...f.row, created_by: who, updated_by: who })
    if (error) return dbFail(error)
    log(data?.id, 'create', `Entry ${f.row!.challan_no} · ${f.row!.party} · ${f.row!.no_of_taka} taka`)
    return NextResponse.json({ ok: true, data })
  }

  if (action === 'update_entry') {
    if (!id) return fail('id required')
    const { data: cur } = await dbSelect<any>('greige_entries', { id: `eq.${id}`, limit: '1' }, 'id,challan_no,no_of_taka,kg,qty')
    if (!cur?.[0]) return fail('Entry not found', 404)
    const f = await entryFields(payload, id)
    if (f.err) return fail(f.err)
    const { error } = await dbUpdate('greige_entries', { id }, { ...f.row, updated_by: who, updated_at: now })
    if (error) return dbFail(error)
    // taka / kg / meter changed → each lot's share again (lot kg = lot taka ÷ entry taka × entry kg)
    const r = f.row!
    if (r.no_of_taka !== cur[0].no_of_taka || String(r.kg) !== String(cur[0].kg ?? null) || String(r.qty) !== String(cur[0].qty ?? null)) {
      const { data: ls } = await dbSelect<any>('greige_lots', { entry_id: `eq.${id}` }, 'id,taka')
      await Promise.all((ls || []).filter((l: any) => l.taka != null).map((l: any) => {
        const ratio = (parseInt(l.taka, 10) || 0) / r.no_of_taka
        return dbUpdate('greige_lots', { id: l.id }, { kg: r.kg != null ? Math.round(r.kg * ratio * 100) / 100 : null, qty: r.qty != null ? Math.round(r.qty * ratio * 100) / 100 : null })
      }))
    }
    log(id, 'edit', `Entry ${r.challan_no} edited`)
    return NextResponse.json({ ok: true })
  }

  // admin: only while no order has taken from its lots
  if (action === 'delete_entry') {
    if (!id) return fail('id required')
    const w = await loadGreigeMatch(null)
    if (!w.ok) return fail(w.error, w.setup ? 409 : 500)
    const lotIds = new Set(w.lots.filter(l => l.entry_id === id).map(l => l.id))
    const users = [...w.use.entries()].filter(([lid]) => lotIds.has(lid)).flatMap(([, u]) => u.orders.map(o => o.order_number))
    if (users.length) return fail(`Orders use this entry's lots (${users.slice(0, 5).join(', ')}${users.length > 5 ? ' …' : ''}) — it can't be deleted.`, 409)
    const e: any = w.entries.find((x: any) => x.id === id)
    const { error } = await dbDelete('greige_entries', { id })      // its lots go with it
    if (error) return fail(error, 500)
    log(id, 'delete', `Entry ${e?.challan_no || id} deleted`)
    return NextResponse.json({ ok: true })
  }

  // ERP entry / Sikka done (server time) · admin can take one back
  if (action === 'mark_step' || action === 'undo_step') {
    const step = payload.step
    if (!id || !['erp', 'sikka'].includes(step)) return fail('id and step (erp | sikka) required')
    const stepName = step === 'erp' ? 'ERP entry' : 'Sikka on greige'
    // each step is its own person's: Greige — ERP entry / Greige — Sikka on greige
    if (action === 'mark_step' && g.user && !hasPage(g.user, [step === 'erp' ? '/greige/erp-entry' : '/greige/sikka'], 'edit'))
      return fail(`You don't have permission for ${stepName} — admin can give it in User Management (Greige — ${stepName}).`, 403)
    const { data: cur } = await dbSelect<any>('greige_entries', { id: `eq.${id}`, limit: '1' }, `id,challan_no,lot_done_at,${step}_done_at`)
    if (!cur?.[0]) return fail('Entry not found', 404)
    if (action === 'mark_step' && !cur[0].lot_done_at) return fail(`Enter the lot no. of ${cur[0].challan_no} first — ${stepName} comes after it.`, 409)
    const done = !!cur[0][`${step}_done_at`]
    if (action === 'mark_step' && done) return fail(`${step === 'erp' ? 'ERP entry' : 'Sikka'} is already done.`, 409)
    if (action === 'undo_step' && !done) return fail('Nothing to undo.', 409)
    const patch: any = action === 'mark_step' ? { [`${step}_done_at`]: now, [`${step}_done_by`]: who } : { [`${step}_done_at`]: null, [`${step}_done_by`]: null }
    let { error } = await dbUpdate('greige_entries', { id }, { ...patch, updated_at: now })
    if (error && missing50(error)) ({ error } = await dbUpdate('greige_entries', { id }, { [`${step}_done_at`]: patch[`${step}_done_at`] }))
    if (error) return dbFail(error)
    log(id, step, `${cur[0].challan_no}: ${step === 'erp' ? 'ERP entry' : 'Sikka'} ${action === 'mark_step' ? 'done' : 'taken back'}`)
    return NextResponse.json({ ok: true })
  }

  // Lot allocation: the entry's lots replaced in one go (df_replace_lots keeps each lot's status / notes)
  if (action === 'create_lots_bulk') {
    const { entryId, lots } = payload
    if (!entryId || !Array.isArray(lots) || lots.length === 0) return fail('entryId and a non-empty lots array are required')
    const { data: en } = await dbSelect<any>('greige_entries', { id: `eq.${entryId}`, limit: '1' }, 'id,challan_no,fin_year,received_date,created_at')
    if (!en?.[0]) return fail('Greige entry not found', 404)
    const clean = lots.map((l: any) => ({
      lotNumber: l.lotNumber != null ? String(l.lotNumber).trim() : null,
      taka: l.taka != null && l.taka !== '' ? parseInt(l.taka) : null,
      kg:   l.kg   != null && l.kg   !== '' ? parseFloat(l.kg)  : null,
      qty:  l.qty  != null && l.qty  !== '' ? parseFloat(l.qty) : null,
    })).filter((l: any) => l.lotNumber)
    if (!clean.length) return fail('Enter at least one Lot Number.')
    const keys = clean.map((l: any) => lotKey(l.lotNumber))
    const bad = clean.filter((_: any, i: number) => !keys[i]).map((l: any) => l.lotNumber)
    if (bad.length) return fail(`No lot number in: ${bad.join(', ')}`)
    const twice = keys.filter((k: any, i: number) => keys.indexOf(k) !== i)
    if (twice.length) return fail(`Lot ${twice[0]} is entered twice.`)
    const fy = en[0].fin_year || finYearOf(en[0].received_date || en[0].created_at)
    const { data: taken, error: tErr } = await dbSelect<any>('greige_lots', { fin_year: `eq.${fy}`, lot_key: `in.(${keys.map(k => `"${k}"`).join(',')})`, entry_id: `neq.${entryId}` }, 'lot_number,entry_id')
    if (tErr && !missing50(tErr)) return fail(tErr, 500)
    if (taken?.length) {
      const { data: other } = await dbSelect<any>('greige_entries', { id: `eq.${taken[0].entry_id}`, limit: '1' }, 'challan_no,party')
      return fail(`Lot ${taken[0].lot_number} is already on challan ${other?.[0]?.challan_no || '?'} (${other?.[0]?.party || ''}) in ${fy}.`, 409)
    }
    const r = await rpc<any[]>('df_replace_lots', { p_entry: entryId, p_lots: clean })
    if (r.error) return dbFail(r.error)
    await dbUpdate('greige_entries', { id: entryId }, { lot_done_by: who, updated_at: now }).then(() => {}, () => {})
    log(entryId, 'lots', `${en[0].challan_no}: lots ${clean.map((l: any) => l.lotNumber).join(', ')}`)
    return NextResponse.json({ ok: true, data: r.data || [] })
  }

  // Lot Details → Recheck · Greige Recheck → Resolved
  if (action === 'update_lot') {
    if (!id) return fail('id required')
    const status = payload.status === 'recheck' ? 'recheck' : payload.status === 'active' || payload.status === 'done' ? 'active' : null
    if (!status) return fail('status must be recheck or active')
    const note = txt(payload.notes, 500)
    if (status === 'recheck' && !note) return fail('Write why the lot needs a recheck.')
    const { data: cur } = await dbSelect<any>('greige_lots', { id: `eq.${id}`, limit: '1' }, 'id,lot_number')
    if (!cur?.[0]) return fail('Lot not found', 404)
    const { error } = await dbUpdate('greige_lots', { id }, { status, notes: note, updated_at: now })
    if (error) return fail(error, 500)
    log(id, 'lot_status', `Lot ${cur[0].lot_number}: ${status === 'recheck' ? 'marked for recheck' : 'recheck resolved'}${note ? ' — ' + note : ''}`)
    return NextResponse.json({ ok: true })
  }

  // ── Orders without Greige lot ─────────────────────────────────────────────
  const orderOf = async (oid: any) => {
    if (!oid) return null
    const { data } = await dbSelect<any>('orders', { id: `eq.${oid}`, limit: '1' }, 'id,order_number')
    return data?.[0] || null
  }
  if (action === 'report_close' || action === 'report_reopen') {
    const o = await orderOf(payload.order_id)
    if (!o) return fail('Order not found', 404)
    const remark = txt(payload.remark, 500)
    if (action === 'report_close' && !remark) return fail('Write why it is closed.')
    const row = action === 'report_close'
      ? { order_id: o.id, closed_at: now, closed_by: who, close_remark: remark, updated_at: now }
      : { order_id: o.id, closed_at: null, closed_by: null, close_remark: null, updated_at: now }
    const { error } = await dbUpsert('greige_order_notes', row, 'order_id')
    if (error) return dbFail(error)
    log(o.id, 'greige_report', `${o.order_number}: ${action === 'report_close' ? 'closed — ' + remark : 'opened again'}`)
    return NextResponse.json({ ok: true })
  }
  // two years have this lot number: which one the order used (null = the newest again)
  if (action === 'pick_year') {
    const o = await orderOf(payload.order_id)
    if (!o) return fail('Order not found', 404)
    const year = payload.year ? String(payload.year) : null
    if (year && !/^\d{2}-\d{2}$/.test(year)) return fail('year like 26-27')
    const { error } = await dbUpsert('greige_order_notes', { order_id: o.id, picked_year: year, picked_by: year ? who : null, picked_at: year ? now : null, updated_at: now }, 'order_id')
    if (error) return dbFail(error)
    log(o.id, 'greige_lot_year', `${o.order_number}: lot year ${year || 'back to newest'}`)
    return NextResponse.json({ ok: true })
  }

  return fail(`Unknown action "${action}"`)
}
