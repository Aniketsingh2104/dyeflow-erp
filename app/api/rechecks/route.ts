// /api/rechecks — Lab recheck / Greige recheck asked from the supervisor page.
//   ask      supervisor ticks Lab recheck / Greige recheck (with a reason)
//   withdraw supervisor takes the tick back (only while not answered; a failed Greige recheck needs a reason)
//   receive  supervisor ticks / unticks Lab receive by hand
//   answer   Lab: done · Greige: ok / fail (with a remark) — Lab done ticks Lab receive on the order
// Table: order_rechecks (dyeflow-section49-order-rechecks.sql). The ticks stay on the order.
import { NextRequest, NextResponse } from 'next/server'
import { dbSelect, dbSelectIn, dbInsert, dbUpdate, auditLog } from '@/lib/supabase'
import { guard, hasPage } from '@/lib/access'

const NEED_SQL = 'Run dyeflow-section49-order-rechecks.sql in the Supabase SQL Editor first.'
const sqlMissing = (e: string | null) => !!e && /order_rechecks/.test(e) && /(does not exist|schema cache|not find|PGRST205|42P01)/i.test(e)
const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
const ORDER_COLS = 'id,order_number,party,article,color,lab_no,lot_no,challan_no,qty_kg,no_of_taka,status,supervisor_id,supervisors(name)'
const labKey = (v: any) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '')

// GET /api/rechecks[?kind=lab|greige] — newest first, with the order's details.
// A table that is not made yet answers with an empty list (the pages still open).
export async function GET(req: NextRequest) {
  const g = await guard(req, 'rechecks', 'GET'); if (g.deny) return g.deny
  const kind = new URL(req.url).searchParams.get('kind')
  const q: Record<string, string> = { status: 'neq.withdrawn', order: 'asked_at.desc', limit: '3000' }
  if (kind === 'lab' || kind === 'greige') q.kind = `eq.${kind}`
  const { data, error } = await dbSelect<any>('order_rechecks', q, '*')
  if (error) return sqlMissing(error) ? NextResponse.json({ ok: true, data: [], setup: NEED_SQL }) : fail(error, 500)
  const { data: orders } = await dbSelectIn<any>('orders', 'id', (data || []).map(r => r.order_id), ORDER_COLS)
  const byId = new Map((orders || []).map((o: any) => [o.id, o]))
  return NextResponse.json({ ok: true, data: (data || []).map(r => {
    const o: any = byId.get(r.order_id) || {}
    return { ...r, order_number: o.order_number, party: o.party, article: o.article, color: o.color, lab_no: o.lab_no, lot_no: o.lot_no,
      challan_no: o.challan_no, qty_kg: o.qty_kg, no_of_taka: o.no_of_taka, order_status: o.status, supervisor_id: o.supervisor_id, supervisor_name: o.supervisors?.name || null }
  }) })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const action = String(body?.action || '')
  const g = await guard(req, 'rechecks', action); if (g.deny) return g.deny
  const me = g.user, who = me?.username || null
  const now = new Date().toISOString()
  const text = (v: any) => String(v ?? '').trim().slice(0, 500)

  const loadOrder = async (id: any) => {
    if (!id) return null
    const { data } = await dbSelect<any>('orders', { id: `eq.${id}`, limit: '1' }, 'id,order_number,lab_no,lab_recheck,lab_receive,greige_check,status')
    return data?.[0] || null
  }
  // the order's recheck of this kind that is still waiting / failed
  const active = async (orderId: string, kind: string) => {
    const { data, error } = await dbSelect<any>('order_rechecks', { order_id: `eq.${orderId}`, kind: `eq.${kind}`, status: 'in.(open,fail)', limit: '1' }, '*')
    return { row: data?.[0] || null, error }
  }
  const log = (o: any, field: string, note: string) => auditLog({ username: who || undefined, action: 'edit', entity_type: 'order', entity_id: o.id, field, note: `${o.order_number}: ${note}` } as any).catch(() => {})

  // ── supervisor ticks Lab recheck / Greige recheck ─────────────────────────
  if (action === 'ask') {
    const kind = body.kind === 'greige' ? 'greige' : body.kind === 'lab' ? 'lab' : ''
    const reason = text(body.reason)
    if (!kind) return fail('kind must be lab or greige')
    if (!reason) return fail('Write why the recheck is needed.')
    const o = await loadOrder(body.order_id)
    if (!o) return fail('Order not found', 404)
    if (['done', 'cancelled'].includes(o.status)) return fail(`${o.order_number} is ${o.status} — a recheck can't be asked.`)
    const cur = await active(o.id, kind)
    if (sqlMissing(cur.error)) return fail(NEED_SQL, 409)
    if (cur.row) return fail(`${o.order_number} already has a ${kind === 'lab' ? 'Lab' : 'Greige'} recheck ${cur.row.status === 'fail' ? 'that failed' : 'waiting'}.`, 409)
    let labRequestId: string | null = null
    if (kind === 'lab' && labKey(o.lab_no)) {
      const { data: ln } = await dbSelect<any>('lab_numbers', { lab_no_key: `eq.${labKey(o.lab_no)}`, limit: '1' }, 'request_id')
      labRequestId = ln?.[0]?.request_id || null
    }
    const ins = await dbInsert<any>('order_rechecks', { order_id: o.id, kind, status: 'open', reason, asked_by: who, asked_at: now, lab_request_id: labRequestId })
    if (ins.error) return fail(sqlMissing(ins.error) ? NEED_SQL : ins.error, sqlMissing(ins.error) ? 409 : 500)
    const patch = kind === 'lab'
      ? { lab_recheck: true, lab_recheck_at: now, lab_receive: false, lab_receive_at: null }
      : { greige_check: true, greige_check_at: now, greige_recheck_fail_reason: null }
    const up = await dbUpdate('orders', { id: o.id }, { ...patch, updated_at: now })
    if (up.error) return fail(up.error, 500)
    log(o, kind === 'lab' ? 'lab_recheck' : 'greige_check', `${kind === 'lab' ? 'Lab' : 'Greige'} recheck asked — ${reason}`)
    return NextResponse.json({ ok: true })
  }

  // ── supervisor takes the tick back ────────────────────────────────────────
  if (action === 'withdraw') {
    const kind = body.kind === 'greige' ? 'greige' : body.kind === 'lab' ? 'lab' : ''
    if (!kind) return fail('kind must be lab or greige')
    const o = await loadOrder(body.order_id)
    if (!o) return fail('Order not found', 404)
    const cur = await active(o.id, kind)
    if (cur.row?.status === 'fail' && !text(body.note)) return fail('Greige answered Fail — write why the recheck is removed.')
    if (!cur.row) {
      // no waiting recheck: either answered already, or an old tick from before this flow
      const { data: answered } = await dbSelect<any>('order_rechecks', { order_id: `eq.${o.id}`, kind: `eq.${kind}`, status: 'eq.done', limit: '1' }, 'id')
      if (answered?.length) return fail(`${kind === 'lab' ? 'The Lab' : 'Greige'} has already answered this recheck — the tick stays.`, 409)
    } else {
      const w = await dbUpdate('order_rechecks', { id: cur.row.id }, { status: 'withdrawn', withdraw_note: text(body.note) || null, answered_by: who, answered_at: now })
      if (w.error) return fail(w.error, 500)
    }
    const patch = kind === 'lab'
      ? { lab_recheck: false, lab_recheck_at: null, lab_receive: false, lab_receive_at: null }
      : { greige_check: false, greige_check_at: null, greige_recheck_fail_reason: null }
    const up = await dbUpdate('orders', { id: o.id }, { ...patch, updated_at: now })
    if (up.error) return fail(up.error, 500)
    log(o, kind === 'lab' ? 'lab_recheck' : 'greige_check', `${kind === 'lab' ? 'Lab' : 'Greige'} recheck removed${text(body.note) ? ' — ' + text(body.note) : ''}`)
    return NextResponse.json({ ok: true })
  }

  // ── supervisor ticks / unticks Lab receive by hand ────────────────────────
  if (action === 'receive') {
    const on = !!body.on
    const o = await loadOrder(body.order_id)
    if (!o) return fail('Order not found', 404)
    if (on) {
      const cur = await active(o.id, 'lab')
      if (cur.row) await dbUpdate('order_rechecks', { id: cur.row.id }, { status: 'done', result: 'Received by the supervisor', answered_by: who, answered_at: now })
    }
    const up = await dbUpdate('orders', { id: o.id }, { lab_receive: on, lab_receive_at: on ? now : null, updated_at: now })
    if (up.error) return fail(up.error, 500)
    log(o, 'lab_receive', on ? 'Lab receive ticked' : 'Lab receive removed')
    return NextResponse.json({ ok: true })
  }

  // ── Lab / Greige answers ──────────────────────────────────────────────────
  if (action === 'answer') {
    const { data: rows, error } = await dbSelect<any>('order_rechecks', { id: `eq.${body.id}`, limit: '1' }, '*')
    if (error) return fail(sqlMissing(error) ? NEED_SQL : error, 500)
    const r = rows?.[0]
    if (!r) return fail('Recheck not found', 404)
    // Lab pages answer Lab rechecks, Greige pages answer Greige rechecks
    if (me && !me.isAdmin && !hasPage(me, [r.kind === 'lab' ? '/lab' : '/greige/recheck'], 'edit'))
      return fail(`You don't have Edit permission on ${r.kind === 'lab' ? 'Lab' : 'Greige'} pages.`, 403)
    if (!['open', 'fail'].includes(r.status)) return fail(r.status === 'withdrawn' ? 'The supervisor removed this recheck.' : 'This recheck is already answered.', 409)
    const result = String(body.result || '')
    const remark = text(body.remark)
    if (!remark) return fail('Write a remark.')
    const o = await loadOrder(r.order_id)
    if (!o) return fail('Order not found', 404)
    if (r.kind === 'lab') {
      if (result !== 'done') return fail('result must be done')
      const u = await dbUpdate('order_rechecks', { id: r.id }, { status: 'done', result: remark, answered_by: who, answered_at: now })
      if (u.error) return fail(u.error, 500)
      // the Lab finished → Lab receive is ticked on the order
      const up = await dbUpdate('orders', { id: o.id }, { lab_receive: true, lab_receive_at: now, updated_at: now })
      if (up.error) return fail(up.error, 500)
      log(o, 'lab_receive', `Lab recheck done — ${remark}`)
    } else {
      if (!['ok', 'fail'].includes(result)) return fail('result must be ok or fail')
      if (result === 'fail' && r.status === 'fail') return fail('This recheck is already marked Fail.', 409)
      const u = await dbUpdate('order_rechecks', { id: r.id }, { status: result === 'ok' ? 'done' : 'fail', result: remark, answered_by: who, answered_at: now })
      if (u.error) return fail(u.error, 500)
      const up = await dbUpdate('orders', { id: o.id }, { greige_recheck_fail_reason: result === 'fail' ? remark : null, updated_at: now })
      if (up.error) return fail(up.error, 500)
      log(o, 'greige_check', `Greige recheck ${result === 'ok' ? 'OK' : 'FAIL'} — ${remark}`)
    }
    return NextResponse.json({ ok: true })
  }

  return fail(`Unknown action "${action}"`)
}
