/**
 * lib/greigeMatch.ts — which Greige lot an order used, and what is left on each lot.
 *
 * Greige is NOT the source of orders: an order keeps its own lot no. (typed on
 * the order). An order uses a Greige lot only when ALL of these match:
 *   1. lot number — the number part ('SN2627/13365' = '13365' = ' 13365 ');
 *      a letter after it is a part of the same lot ('10766 C' → lot 10766, part C)
 *   2. party — Greige entry party = order party (letters + digits only: case, spaces, symbols ignored)
 *   3. financial year — lot numbers start again from 1 every 1 April:
 *      · the year in the order's lot text ('SN2627/…' → 26-27), else
 *      · the year picked by hand on the report (two years with this number), else
 *      · the newest lot with this number received on or before the order's day
 * Nothing matched → nothing is taken from Greige, and the order is listed on
 * Greige → Orders without Greige lot with the reason.
 * The same number rule is in SQL: public.df_lot_key (dyeflow-section50-greige.sql).
 */

export type Reason = 'no_lot' | 'unreadable' | 'not_in_greige' | 'party_differs' | 'received_later'
export const REASON_TEXT: Record<Reason, string> = {
  no_lot: 'No lot no. on order',
  unreadable: 'Lot no. not readable',
  not_in_greige: 'Lot not in Greige',
  party_differs: 'Party differs',
  received_later: 'Lot received later',
}

export interface GLot {
  id: string; entry_id: string; lot_number: string | null; lot_key?: string | null; fin_year: string | null
  kg: any; qty: any; taka: any; status?: string | null; notes?: string | null
  party?: string | null; challan_no?: string | null; received_date?: string | null; article?: string | null; blend?: string | null
}
export interface GOrder {
  id: string; order_number?: string | null; party?: string | null; lot_no?: string | null; created_at?: string | null
  qty_kg?: any; qty_mtr?: any; no_of_taka?: any; cancelled_kg?: any; status?: string | null
}
export interface GNote { order_id: string; picked_year?: string | null; closed_at?: string | null; closed_by?: string | null; close_remark?: string | null }
export interface Match {
  lot: GLot | null
  reason: Reason | null
  detail: string
  part: string | null
  choices: GLot[]        // more than one lot could be meant (different years) — the newest is used
  picked: boolean        // year picked by hand
}

const IST = 5.5 * 3600000, DAY = 86400000
/** YYYY-MM-DD in India time */
export const ymdIST = (v: any): string => {
  if (!v) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v)
  const t = new Date(v).getTime()
  return isFinite(t) ? new Date(t + IST).toISOString().slice(0, 10) : ''
}
/** financial year '26-27' (1 April – 31 March) */
export function finYearOf(v: any): string {
  const ymd = ymdIST(v)
  if (!ymd) return ''
  const y = parseInt(ymd.slice(0, 4), 10), m = parseInt(ymd.slice(5, 7), 10)
  const a = m >= 4 ? y : y - 1
  const two = (n: number) => String(((n % 100) + 100) % 100).padStart(2, '0')
  return `${two(a)}-${two(a + 1)}`
}
/** party compared on letters + digits only ('K.K. Tex' = 'KK TEX' = 'kk tex') — same as the party picker */
export const normParty = (v: any) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const ddmmyyyy = (ymd: string) => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}` : '-'

/** the lot's number part — same as SQL df_lot_key */
export function lotKey(text: any): string | null {
  const t = String(text ?? '').trim().toUpperCase()
  const rest = t.split('/').pop() || ''
  const m = rest.match(/(\d+)\s*-?\s*[A-Z]?\s*$/)
  if (!m) return null
  const k = m[1].replace(/^0+/, '')
  return k || null
}
/** number, part letter, and the year when the text has one ('SN2627/13365' → 26-27) */
export function parseLot(text: any): { key: string | null; part: string | null; year: string | null } {
  const t = String(text ?? '').trim().toUpperCase()
  const key = lotKey(t)
  const slash = t.lastIndexOf('/')
  const rest = slash >= 0 ? t.slice(slash + 1) : t
  const pm = rest.match(/\d\s*-?\s*([A-Z])\s*$/)
  let year: string | null = null
  if (slash > 0) {
    const ym = t.slice(0, slash).match(/(\d{2})(\d{2})(?!\d)/)
    if (ym && (parseInt(ym[2], 10) === (parseInt(ym[1], 10) + 1) % 100)) year = `${ym[1]}-${ym[2]}`
  }
  return { key, part: pm ? pm[1] : null, year }
}

/** the order's kg / mtr / taka still going on (a partly cancelled order counts only what goes on) */
export function orderShare(o: GOrder): { kg: number; mtr: number; taka: number } {
  const qty = parseFloat(o.qty_kg) || 0
  const cancelled = Math.min(qty, Math.max(0, parseFloat(o.cancelled_kg) || 0))
  if (o.status === 'cancelled' && !(qty - cancelled > 0)) return { kg: 0, mtr: 0, taka: 0 }
  const ratio = qty > 0 ? (qty - cancelled) / qty : 1
  const r2 = (n: number) => Math.round(n * 100) / 100
  return { kg: r2(qty - cancelled), mtr: r2((parseFloat(o.qty_mtr) || 0) * ratio), taka: r2((parseFloat(o.no_of_taka) || 0) * ratio) }
}

export function indexLots(lots: GLot[]): Map<string, GLot[]> {
  const m = new Map<string, GLot[]>()
  for (const l of lots) {
    const k = l.lot_key || lotKey(l.lot_number)
    if (!k) continue
    if (!m.has(k)) m.set(k, [])
    m.get(k)!.push(l)
  }
  return m
}

const none = (reason: Reason, detail: string, part: string | null = null): Match => ({ lot: null, reason, detail, part, choices: [], picked: false })

export function matchOrder(o: GOrder, byKey: Map<string, GLot[]>, note?: GNote | null): Match {
  if (!String(o.lot_no ?? '').trim()) return none('no_lot', 'The order has no lot no.')
  const p = parseLot(o.lot_no)
  if (!p.key) return none('unreadable', `"${String(o.lot_no).trim()}" has no lot number in it`)
  let cands = byKey.get(p.key) || []
  if (!cands.length) return none('not_in_greige', `No Greige lot ${p.key}`, p.part)
  if (p.year) {
    cands = cands.filter(l => l.fin_year === p.year)
    if (!cands.length) return none('not_in_greige', `No Greige lot ${p.key} in year ${p.year}`, p.part)
  }
  const party = normParty(o.party)
  const sameParty = cands.filter(l => normParty(l.party) === party)
  if (!sameParty.length) {
    const others = [...new Set(cands.map(l => String(l.party || '-').trim()))].join(', ')
    return none('party_differs', `Greige lot ${p.key} is ${others} · order is ${String(o.party || '-').trim()}`, p.part)
  }
  const newest = (xs: GLot[]) => [...xs].sort((a, b) => String(b.received_date || '').localeCompare(String(a.received_date || '')) || String(b.fin_year || '').localeCompare(String(a.fin_year || '')))
  // the year picked by hand on Lot Details (only when the lot text has no year)
  if (!p.year && note?.picked_year) {
    const pk = sameParty.filter(l => l.fin_year === note.picked_year)
    if (pk.length) return { lot: newest(pk)[0], reason: null, detail: '', part: p.part, choices: sameParty.length > 1 ? newest(sameParty) : [], picked: true }
    // that year has no such lot any more → the automatic rule below
  }
  const day = ymdIST(o.created_at)
  const inTime = p.year || !day ? sameParty : sameParty.filter(l => !l.received_date || String(l.received_date) <= day)
  if (!inTime.length) {
    const first = [...sameParty].sort((a, b) => String(a.received_date).localeCompare(String(b.received_date)))[0]
    return none('received_later', `Greige lot ${p.key} (${first.fin_year}) received ${ddmmyyyy(String(first.received_date || ''))}, after the order (${ddmmyyyy(day)})`, p.part)
  }
  const sorted = newest(inTime)
  return { lot: sorted[0], reason: null, detail: '', part: p.part, choices: sorted.length > 1 ? sorted : [], picked: false }
}

export interface LotUse { kg: number; mtr: number; taka: number; orders: { id: string; order_number: string; kg: number; taka: number; part: string | null; multi: boolean }[] }
export type LotState = 'unused' | 'inuse' | 'usedup' | 'over' | 'recheck'
export const LOT_STATE_TEXT: Record<LotState, string> = { unused: 'Not used yet', inuse: 'In use', usedup: 'Used up', over: 'Over-used', recheck: 'Recheck' }

/** every order matched; what each lot gave out */
export function matchAll(orders: GOrder[], lots: GLot[], notes: GNote[] = []) {
  const byKey = indexLots(lots)
  const noteOf = new Map(notes.map(n => [n.order_id, n]))
  const byOrder = new Map<string, Match>()
  const use = new Map<string, LotUse>()
  for (const o of orders) {
    const m = matchOrder(o, byKey, noteOf.get(o.id))
    byOrder.set(o.id, m)
    if (!m.lot) continue
    const s = orderShare(o)
    if (!s.kg && !s.taka && o.status === 'cancelled') continue
    const u = use.get(m.lot.id) || { kg: 0, mtr: 0, taka: 0, orders: [] }
    u.kg += s.kg; u.mtr += s.mtr; u.taka += s.taka
    u.orders.push({ id: o.id, order_number: String(o.order_number || ''), kg: s.kg, taka: s.taka, part: m.part, multi: m.choices.length > 1 })
    use.set(m.lot.id, u)
  }
  return { byOrder, use }
}

/** pending kg / mtr / taka on a lot and its state (kg within 0.5 = used up) */
export function lotBalance(l: GLot, u: LotUse | undefined) {
  const used = u || { kg: 0, mtr: 0, taka: 0, orders: [] }
  const r2 = (n: number) => Math.round(n * 100) / 100
  const kg = l.kg != null && l.kg !== '' ? r2((parseFloat(l.kg) || 0) - used.kg) : null
  const mtr = l.qty != null && l.qty !== '' ? r2((parseFloat(l.qty) || 0) - used.mtr) : null
  const taka = l.taka != null && l.taka !== '' ? r2((parseFloat(l.taka) || 0) - used.taka) : null
  const left = kg ?? taka
  let state: LotState = 'inuse'
  if (l.status === 'recheck') state = 'recheck'
  else if (!used.orders.length) state = 'unused'
  else if (left != null && left < -(kg != null ? 0.5 : 0)) state = 'over'
  else if (left != null && Math.abs(left) <= (kg != null ? 0.5 : 0)) state = 'usedup'
  return { kg, mtr, taka, state, used }
}

/**
 * When a Greige step is due: start + hours, counting nights (the factory runs
 * shifts) but not Sundays / holidays (off = YYYY-MM-DD days, India time).
 */
export function addHoursSkipping(start: any, hours: number, off: Set<string>): number {
  let t = new Date(start).getTime(), left = Math.max(0, hours) * 3600000
  if (!isFinite(t)) return NaN
  for (let guard = 0; left > 0 && guard < 400; guard++) {
    const dayStart = Math.floor((t + IST) / DAY) * DAY - IST, next = dayStart + DAY
    if (off.has(new Date(dayStart + IST).toISOString().slice(0, 10))) { t = next; continue }
    const step = Math.min(left, next - t)
    t += step; left -= step
  }
  return t
}
