/**
 * lib/greigeServer.ts — Greige data on the server: entries + lots + orders
 * matched (lib/greigeMatch.ts), the Greige settings, and the report
 * "Orders without Greige lot". Used by /api/greige and the bell notices.
 */
import { dbSelect, dbSelectAll } from '@/lib/supabase'
import { matchAll, lotBalance, REASON_TEXT, ymdIST, GLot, GOrder, GNote, Match } from '@/lib/greigeMatch'

export const NEED_SQL_50 = 'Run dyeflow-section50-greige.sql in the Supabase SQL Editor first.'
export const missing50 = (e: string | null | undefined) =>
  !!e && /(fin_year|lot_key|greige_order_notes|_done_by|created_by|updated_by)/.test(e) && /(does not exist|schema cache|not find|PGRST20|42703|42P01)/i.test(e)

export interface GreigeSettings { lotHours: number; erpHours: number; sikkaHours: number; checkFrom: string }
export const DEFAULT_GREIGE: GreigeSettings = { lotHours: 6, erpHours: 24, sikkaHours: 24, checkFrom: '' }
export function greigeSettingsFrom(v: any): GreigeSettings {
  const h = (x: any, d: number) => { const n = parseFloat(x); return isFinite(n) && n > 0 && n <= 720 ? n : d }
  return {
    lotHours: h(v?.lotHours, 6), erpHours: h(v?.erpHours, 24), sikkaHours: h(v?.sikkaHours, 24),
    checkFrom: /^\d{4}-\d{2}-\d{2}$/.test(String(v?.checkFrom || '')) ? String(v.checkFrom) : '',
  }
}
export async function loadGreigeSettings(): Promise<GreigeSettings> {
  const { data } = await dbSelect<any>('settings', { key: 'eq.greige', limit: '1' }, 'value')
  return greigeSettingsFrom(data?.[0]?.value)
}

const ENTRY_COLS = 'id,party,challan_no,no_of_taka,qty,kg,article,blend,received_date,fin_year,created_at'
const LOT_COLS = 'id,entry_id,lot_number,lot_key,fin_year,kg,qty,taka,status,notes,created_at,updated_at'
const ORDER_COLS = 'id,order_number,party,sub_party,lot_no,challan_no,created_at,qty_kg,qty_mtr,no_of_taka,cancelled_kg,status,article,color,supervisor_id,supervisors(name)'

/** every lot (with its entry's party / challan / date) and every order, matched */
export async function loadGreigeMatch(visible: Set<string> | null = null) {
  const [e, l, o, n, s] = await Promise.all([
    dbSelectAll<any>('greige_entries', { order: 'created_at.desc,id.asc' }, ENTRY_COLS),
    dbSelectAll<any>('greige_lots', { order: 'created_at.asc,id.asc' }, LOT_COLS),
    dbSelectAll<any>('orders', { order: 'created_at.asc,id.asc' }, ORDER_COLS),
    dbSelectAll<any>('greige_order_notes', { order: 'order_id.asc' }, '*'),
    loadGreigeSettings(),
  ])
  const error = e.error || l.error || o.error || n.error
  if (error) return { ok: false as const, error: missing50(error) ? NEED_SQL_50 : error, setup: missing50(error) }
  const entryById = new Map((e.data || []).map((x: any) => [x.id, x]))
  const lots: GLot[] = (l.data || []).map((x: any) => {
    const en: any = entryById.get(x.entry_id) || {}
    return { ...x, party: en.party ?? null, challan_no: en.challan_no ?? null, received_date: en.received_date ?? null,
      article: en.article ?? null, blend: en.blend ?? null, entry_taka: en.no_of_taka ?? null, entry_kg: en.kg ?? null }
  })
  const orders: GOrder[] = (o.data || []).filter((x: any) => !visible || visible.has(x.id))
  const notes: GNote[] = n.data || []
  const m = matchAll(orders, lots, notes)
  return { ok: true as const, entries: e.data || [], lots, orders, notes, settings: s, ...m }
}

/** one row per lot: what orders took and what is left */
export function stockRows(lots: GLot[], use: Map<string, any>, byOrder: Map<string, Match>, rechecks: Map<string, { status: string; reason: string | null; result: string | null }> = new Map()) {
  return lots.map(l => {
    // Recheck comes only from a supervisor's Greige recheck on an order that uses this lot
    // (waiting or failed) — a lot is no longer marked by hand, so its own status is not read.
    const b = lotBalance({ ...l, status: 'active' } as GLot, use.get(l.id))
    const asked = b.used.orders.filter(u => rechecks.has(u.id)).map(u => ({ order_number: u.order_number, ...rechecks.get(u.id)! }))
    if (asked.length) b.state = 'recheck'
    const orders = b.used.orders.map(u => {
      const m = byOrder.get(u.id)
      return { ...u, choices: (m?.choices || []).map(c => ({ fin_year: c.fin_year, challan_no: c.challan_no, received_date: c.received_date })), picked: !!m?.picked }
    })
    return { ...l, pending_kg: b.kg, pending_mtr: b.mtr, pending_taka: b.taka, state: b.state,
      used_kg: Math.round(b.used.kg * 100) / 100, used_mtr: Math.round(b.used.mtr * 100) / 100, used_taka: Math.round(b.used.taka * 100) / 100, used_orders: orders, rechecks: asked }
  })
}

/** "Orders without Greige lot": open orders received from the start date */
export function reportRows(orders: any[], byOrder: Map<string, Match>, notes: GNote[], checkFrom: string) {
  const noteOf = new Map(notes.map(n => [n.order_id, n]))
  const out: any[] = []
  for (const o of orders) {
    if (['done', 'cancelled'].includes(String(o.status || ''))) continue
    if (checkFrom && ymdIST(o.created_at) < checkFrom) continue
    const m = byOrder.get(o.id)
    const note: any = noteOf.get(o.id)
    const closed = !!note?.closed_at
    if (m?.lot && !closed) continue
    out.push({
      order_id: o.id, order_number: o.order_number, order_date: ymdIST(o.created_at), party: o.party, sub_party: o.sub_party,
      article: o.article, color: o.color, lot_no: o.lot_no, challan_no: o.challan_no, qty_kg: o.qty_kg, no_of_taka: o.no_of_taka,
      supervisor: o.supervisors?.name || '', supervisor_id: o.supervisor_id,
      tab: m?.lot ? 'matched' : closed ? 'closed' : 'open',
      reason: m?.reason || null, reason_text: m?.reason ? REASON_TEXT[m.reason] : '', detail: m?.detail || '',
      matched_lot: m?.lot ? `${m.lot.lot_number} (${m.lot.fin_year})` : '',
      closed_at: note?.closed_at || null, closed_by: note?.closed_by || null, close_remark: note?.close_remark || null,
    })
  }
  return out
}
