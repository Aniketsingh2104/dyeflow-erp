/**
 * lib/imsCalc.ts — Colour Store IMS numbers worked out from the daily stock
 * uploads (colour_store_stock, one balance per item per upload day).
 *
 *   actual avg/day  = total fall of the stock over the last N days of uploads
 *                     ÷ working days in that span (Sundays not counted);
 *                     only when the item has at least minUploads upload days
 *   last fall       = the last upload day the stock went down (= it was used)
 *   non-moving      = stock > 0, uploads cover at least N days, and no fall in the last N days
 *   runs out        = stock ÷ avg (actual, else the typed avg) → a working date
 *   order today     = runs out within the lead time, or empty while still in use
 *   month in / out  = rises (inward) and falls (outward) between upload days
 * A rise and a fall on the same day can't be seen — only the day's balance is uploaded.
 */

export interface Pt { date: string; kg: number }
export interface ImsSettings { nonMovingDays: number; actualDays: number; minUploads: number; alertHour: number }
export const DEFAULT_IMS: ImsSettings = { nonMovingDays: 30, actualDays: 60, minUploads: 10, alertHour: 12 }
export function imsSettingsFrom(v: any): ImsSettings {
  const n = (x: any, d: number, lo: number, hi: number) => { const k = parseFloat(x); return isFinite(k) && k >= lo && k <= hi ? k : d }
  return { nonMovingDays: n(v?.nonMovingDays, 30, 7, 365), actualDays: n(v?.actualDays, 60, 14, 365),
    minUploads: n(v?.minUploads, 10, 3, 100), alertHour: n(v?.alertHour, 12, 0, 23) }
}

const DAY = 86400000
const ms = (ymd: string) => Date.parse(ymd + 'T00:00:00Z')
export const ymdAdd = (ymd: string, n: number) => new Date(ms(ymd) + n * DAY).toISOString().slice(0, 10)
export const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / DAY)
const isSunday = (ymd: string) => new Date(ms(ymd)).getUTCDay() === 0
/** working days after `from` up to and including `to` (Sundays not counted) */
export function workDays(from: string, to: string): number {
  let n = 0
  for (let d = ymdAdd(from, 1); d <= to; d = ymdAdd(d, 1)) if (!isSunday(d)) n++
  return n
}
/** the date `n` working days after `from` (Sundays skipped) */
export function addWorkDays(from: string, n: number): string {
  let d = from, k = 0
  while (k < n) { d = ymdAdd(d, 1); if (!isSunday(d)) k++ }
  return d
}

export type ImsStatus = 'crit' | 'warn' | 'ok' | 'excess' | 'zero' | 'nonmoving' | 'notinreport' | 'none'

export interface ImsCalc {
  stockKg: number | null          // on the latest upload day (null = not in that day's report)
  actualAvg: number | null        // kg per working day from the uploads
  actualDays: number              // upload days used for it
  lastFall: string | null
  nonMoving: boolean
  useAvg: number | null           // the avg used for the run-out date (actual, else typed)
  daysLeft: number | null
  runsOut: string | null
  orderToday: boolean
  status: ImsStatus
  pct: number | null              // stock ÷ MAX
}

/**
 * pts: this item's uploads, any order (kg). latest: the latest upload day of
 * the whole store. typedAvg / maxKg / leadDays from Colour Chemical Master.
 */
export function imsCalc(pts: Pt[], latest: string | null, typedAvg: number | null, maxKg: number | null, leadDays: number | null, s: ImsSettings = DEFAULT_IMS): ImsCalc {
  const p = [...pts].sort((a, b) => a.date.localeCompare(b.date))
  const last = p.length ? p[p.length - 1] : null
  const inReport = !!(latest && last && last.date === latest)
  const stockKg = inReport ? last!.kg : null
  // actual avg over the last N days of uploads
  let actualAvg: number | null = null, actualDays = 0
  if (latest) {
    const from = ymdAdd(latest, -s.actualDays)
    const win = p.filter(x => x.date >= from && x.date <= latest)
    actualDays = win.length
    if (win.length >= s.minUploads) {
      let fall = 0
      for (let i = 1; i < win.length; i++) fall += Math.max(0, win[i - 1].kg - win[i].kg)
      const wd = workDays(win[0].date, win[win.length - 1].date)
      actualAvg = wd > 0 ? Math.round((fall / wd) * 1000) / 1000 : null
    }
  }
  let lastFall: string | null = null
  for (let i = 1; i < p.length; i++) if (p[i].kg < p[i - 1].kg - 0.0005) lastFall = p[i].date
  const covers = !!(latest && p.length && daysBetween(p[0].date, latest) >= s.nonMovingDays)
  const nonMoving = stockKg != null && stockKg > 0 && covers && (!lastFall || daysBetween(lastFall, latest!) >= s.nonMovingDays)
  const useAvg = actualAvg != null ? actualAvg : (typedAvg != null && typedAvg > 0 ? typedAvg : null)
  let daysLeft: number | null = null, runsOut: string | null = null
  if (stockKg != null && stockKg > 0 && useAvg && useAvg > 0 && !nonMoving) {
    daysLeft = Math.round((stockKg / useAvg) * 10) / 10
    runsOut = addWorkDays(latest!, Math.max(1, Math.floor(daysLeft)))
  }
  const inUse = actualAvg != null ? actualAvg > 0 : !!(typedAvg && typedAvg > 0)
  const orderToday = stockKg != null && (
    (stockKg <= 0 && inUse) ||
    (daysLeft != null && leadDays != null && daysLeft <= leadDays))
  const pct = stockKg != null && maxKg && maxKg > 0 ? stockKg / maxKg : null
  let status: ImsStatus
  if (stockKg == null) status = latest ? 'notinreport' : 'none'
  else if (stockKg <= 0) status = 'zero'
  else if (nonMoving) status = 'nonmoving'
  else if (pct == null) status = 'none'
  else status = pct > 1 ? 'excess' : pct >= 0.66 ? 'ok' : pct >= 0.33 ? 'warn' : 'crit'
  return { stockKg, actualAvg, actualDays, lastFall, nonMoving, useAvg, daysLeft, runsOut, orderToday, status, pct }
}

/**
 * The store report leaves out items with no balance (no 0 rows in any upload):
 * a day missing from an item's uploads AFTER its first upload counts as 0 kg.
 * allDates = every upload day of the store. Items never in any upload stay empty.
 */
export function fillGaps(pts: Pt[], allDates: string[]): { pts: Pt[]; filled: Set<string> } {
  const filled = new Set<string>()
  if (!pts.length) return { pts, filled }
  const have = new Set(pts.map(x => x.date))
  const first = pts.reduce((m, x) => x.date < m ? x.date : m, pts[0].date)
  const out = [...pts]
  for (const d of allDates) if (d > first && !have.has(d)) { out.push({ date: d, kg: 0 }); filled.add(d) }
  return { pts: out.sort((a, b) => a.date.localeCompare(b.date)), filled }
}

export interface ExcessBuy { date: string; prevDate: string; prev: number; kg: number; inc: number }
/**
 * Bought in excess: the previous upload was ABOVE MAX and this upload is higher —
 * the increase counts as a purchase made while the stock was in excess.
 * pts: the item's uploads with the gaps filled (fillGaps); maxKg from Colour Chemical Master.
 */
export function excessBuys(pts: Pt[], maxKg: number | null): ExcessBuy[] {
  if (maxKg == null || !(maxKg > 0)) return []
  const p = [...pts].sort((a, b) => a.date.localeCompare(b.date))
  const out: ExcessBuy[] = []
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i]
    if (a.kg > maxKg && b.kg > a.kg + 0.0005)
      out.push({ date: b.date, prevDate: a.date, prev: a.kg, kg: b.kg, inc: Math.round((b.kg - a.kg) * 1000) / 1000 })
  }
  return out
}

/** the typed avg looks wrong: less than half or more than double the actual */
export const avgOff = (typed: number | null, actual: number | null) =>
  actual != null && typed != null && typed > 0 && actual > 0 && (actual > 2 * typed || actual < 0.5 * typed)

/** one month (YYYY-MM): opening, inward (rises), outward (falls), balance — null when no upload that month */
export function monthInOut(pts: Pt[], month: string) {
  const p = [...pts].sort((a, b) => a.date.localeCompare(b.date))
  const inM = p.filter(x => x.date.slice(0, 7) === month)
  if (!inM.length) return null
  const before = p.filter(x => x.date < month + '-01')
  const opening = before.length ? before[before.length - 1].kg : inM[0].kg
  let inward = 0, outward = 0, prev = opening
  for (const x of inM) { if (x.kg > prev) inward += x.kg - prev; else outward += prev - x.kg; prev = x.kg }
  const r3 = (v: number) => Math.round(v * 1000) / 1000
  return { opening: r3(opening), inward: r3(inward), outward: r3(outward), balance: r3(prev), uploads: inM.length, openingFromPrev: before.length > 0 }
}
