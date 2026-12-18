/**
 * lib/workdays.ts — ONE working-day rule for the Date Calculator and the
 * machine sheets (they used to disagree about Sundays).
 *
 * Non-working days = Holiday Master dates, plus every Sunday when Factory
 * Settings → "Sunday is a holiday" is on (the default). To work a single
 * Sunday, turn that off and list the Sundays off in Holiday Master instead.
 */
import { addDaysYMD } from '@/lib/istDate'

const isSundayYMD = (ymd: string) => new Date(ymd + 'T00:00:00Z').getUTCDay() === 0

/**
 * The set of non-working days ('YYYY-MM-DD'): the holidays given, plus all
 * Sundays from 2024 to 2032 when sundayOff is true.
 */
export function buildHolidaySet(holidays: any[], sundayOff = true): Set<string> {
  const s = new Set<string>()
  for (const h of holidays || []) {
    const raw = typeof h === 'string' ? h : (h?.holiday_date || h?.date)
    if (raw) s.add(String(raw).slice(0, 10))
  }
  if (sundayOff) {
    let d = '2024-01-07'                       // a Sunday
    while (d < '2033-01-01') { s.add(d); d = addDaysYMD(d, 7) }
  }
  return s
}

export const isWorkingDay = (ymd: string, holidaySet: Set<string>) => !holidaySet.has(ymd)

/** The date `n` working days after `ymd` (n = 0 → ymd itself). */
export function addWorkingDays(ymd: string, n: number, holidaySet: Set<string>): string {
  if (!ymd || n < 0) return ymd
  let d = ymd, added = 0
  for (let guard = 0; added < n && guard < 5000; guard++) {
    d = addDaysYMD(d, 1)
    if (!holidaySet.has(d)) added++
  }
  return d
}

/**
 * Simple planned date of a plan number: `perDay` numbers per working day,
 * starting the working day after the machine's numbering base date
 * (#1–3 → day 1, #4–6 → day 2 …). Kept as a fallback; machine sheets now
 * use scheduleDates() below (hours per process).
 */
export function plannedDateForNumber(planNumber: number, baseYMD: string, holidaySet: Set<string>, perDay = 3): string {
  if (!planNumber || planNumber < 1 || !baseYMD) return ''
  return addWorkingDays(baseYMD, Math.floor((planNumber - 1) / perDay) + 1, holidaySet)
}

/** Factory Settings → "Sunday is a holiday" (on unless switched off). */
export const sundayOffFrom = (factorySettings: any) => factorySettings?.sundayHoliday !== false

export { isSundayYMD }

// ── Hours-based day planning ───────────────────────────────────────────────
// Machine sheet plan numbers fill each working day by HOURS: every process
// takes Process Master → Hours per batch (blank = Factory Settings default),
// rows run one after another in number order, and a row's planned date is the
// working day on which it starts (base date + day + 1). With 24 h/day and
// 8 h per batch this is the old "3 per day"; D 8 h + S 4 h → #1 D, #2 D,
// #3 S, #4 S on day 1, #5 D on day 2.
export interface HoursSettings { hoursPerDay: number; defaultBatchHours: number; hoursByCode: Record<string, number> }
export const DEFAULT_HOURS: HoursSettings = { hoursPerDay: 24, defaultBatchHours: 8, hoursByCode: {} }

export function hoursSettingsFrom(factory: any, processes: { code: string; hours_per_batch?: any }[] | null | undefined,
  machineHours?: Record<string, any> | null): HoursSettings {
  const num = (v: any, d: number) => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : d }
  const hoursByCode: Record<string, number> = {}
  for (const p of processes || []) { const h = parseFloat(p.hours_per_batch); if (isFinite(h) && h > 0) hoursByCode[String(p.code)] = h }
  // Machine Master → ⏱ Hours: this machine's own hours win over Process Master
  for (const [code, v] of Object.entries(machineHours || {})) { const h = parseFloat(v as any); if (isFinite(h) && h > 0) hoursByCode[String(code)] = h }
  return { hoursPerDay: num(factory?.hoursPerDay, 24), defaultBatchHours: num(factory?.defaultBatchHours, 8), hoursByCode }
}

export const hoursForCode = (code: string | null | undefined, hs: HoursSettings) => (code && hs.hoursByCode[code]) || hs.defaultBatchHours

// ── Machine cleaning ───────────────────────────────────────────────────────
// Machine Master → Cleaning days (days of the month, e.g. 2 and 17) and
// Cleaning hours (blank = Factory Settings → Default cleaning hours).
// A cleaning day on a Sunday / holiday moves to the next working day.
export interface CleaningPlan { days: number[]; hours: number }

/** Clean the "2, 17" style list: whole days 1–31, no repeats, sorted. */
export function cleanCleaningDays(v: any): number[] {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[^0-9]+/)
  return [...new Set(list.map((x: any) => parseInt(x, 10)).filter((n: number) => n >= 1 && n <= 31))].sort((a, b) => a - b)
}

export function cleaningPlanFrom(machine: any, factory: any): CleaningPlan | null {
  const days = cleanCleaningDays(machine?.cleaning_days)
  if (!days.length) return null
  const own = parseFloat(machine?.cleaning_hours)
  const def = parseFloat(factory?.defaultCleaningHours)
  const hours = isFinite(own) && own >= 0 ? own : isFinite(def) && def >= 0 ? def : 4
  return { days, hours }
}

/** The cleaning date of one month ('YYYY-MM') for day-of-month `dom`
 *  (30/31 in a short month → its last day), moved off Sundays / holidays. */
function cleaningDateIn(ym: string, dom: number, holidaySet: Set<string>): string {
  const [y, m] = ym.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  let d = `${ym}-${String(Math.min(dom, last)).padStart(2, '0')}`
  for (let g = 0; holidaySet.has(d) && g < 60; g++) d = addDaysYMD(d, 1)
  return d
}

/** Every cleaning date from `fromYMD` to `toYMD` (both included). */
export function cleaningDates(plan: CleaningPlan | null, fromYMD: string, toYMD: string, holidaySet: Set<string>): Set<string> {
  const out = new Set<string>()
  if (!plan || !plan.days.length || !fromYMD || !toYMD) return out
  let ym = addDaysYMD(fromYMD, -40).slice(0, 7)          // a cleaning moved from last month may land here
  const end = toYMD.slice(0, 7)
  for (let g = 0; ym <= end && g < 240; g++) {
    for (const dom of plan.days) { const d = cleaningDateIn(ym, dom, holidaySet); if (d >= fromYMD && d <= toYMD) out.add(d) }
    const [y, m] = ym.split('-').map(Number)
    ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  }
  return out
}

/** The latest cleaning day on or before `todayYMD` (looking back `backDays`),
 *  or null — the one the machine sheet banner asks about. */
export function latestCleaningDue(plan: CleaningPlan | null, todayYMD: string, holidaySet: Set<string>, backDays = 16): string | null {
  const list = [...cleaningDates(plan, addDaysYMD(todayYMD, -backDays), todayYMD, holidaySet)].sort()
  return list.length ? list[list.length - 1] : null
}

/** Is `ymd` a cleaning day of this machine? (the date it falls on after moving off holidays) */
export const isCleaningDay = (plan: CleaningPlan | null, ymd: string, holidaySet: Set<string>) =>
  !!ymd && cleaningDates(plan, ymd, ymd, holidaySet).has(ymd)

/**
 * Planned date for every numbered row on one machine.
 * items: [{ num, code }] (any order, duplicates of a number share its slot) → Map num → YYYY-MM-DD
 */
export function scheduleDates(items: { num: number; code: string; ready?: string }[], baseYMD: string, holidaySet: Set<string>,
  hs: HoursSettings = DEFAULT_HOURS, cleaning: CleaningPlan | null = null, minDay = ''): Map<number, string> {
  const out = new Map<number, string>()
  if (!baseYMD) return out
  // one entry per number (a collab group shares it): its process and the LATEST ready day of its batches
  const byNum = new Map<number, { code: string; ready: string }>()
  for (const i of items) {
    if (!(i.num > 0)) continue
    const cur = byNum.get(i.num)
    if (!cur) byNum.set(i.num, { code: i.code, ready: i.ready || '' })
    else if ((i.ready || '') > cur.ready) cur.ready = i.ready || ''
  }
  const pending = Array.from(byNum.keys()).sort((a, b) => a - b)
  if (!pending.length) return out
  const hpd = hs.hoursPerDay
  // day 1 = the working day after the machine's start date — and never before minDay (today)
  let start = addWorkingDays(baseYMD, 1, holidaySet)
  if (minDay && start < minDay) { start = minDay; for (let g = 0; holidaySet.has(start) && g < 60; g++) start = addDaysYMD(start, 1) }
  // cleaning dates far enough ahead (one batch can need many days)
  const clean = cleaningDates(cleaning, start, addDaysYMD(start, 400 + Math.ceil(pending.length * 2)), holidaySet)
  const cleanHrs = cleaning ? Math.min(Math.max(cleaning.hours, 0), hpd) : 0
  const isClean = (d: string) => cleanHrs > 0 && clean.has(d)
  // t = hours already used on day d. A batch starts on d while t < hours per
  // day and may run on into the next day (the old rule). On a cleaning day the
  // cleaning hours are used first, and a batch that can't FINISH in what is
  // left of that day moves to the next working day.
  // Ready days: numbers go in order, but a number whose batch is not ready yet
  // (earlier steps still to do) waits for its ready day — the next ready
  // numbers move up into its place (numbers never change).
  let d = start, t = isClean(start) ? cleanHrs : 0
  const nextDay = (carry: number) => { d = addWorkingDays(d, 1, holidaySet); t = carry + (isClean(d) ? cleanHrs : 0) }
  for (let guard = 0; pending.length && guard < 20000; guard++) {
    if (t >= hpd - 1e-9) { nextDay(Math.max(0, t - hpd)); continue }
    const k = pending.findIndex(n => (byNum.get(n)!.ready || '') <= d)
    if (k < 0) { nextDay(0); continue }                       // nothing ready today → the next day
    const n = pending[k]
    const h = hoursForCode(byNum.get(n)!.code, hs)
    if (isClean(d) && t + h > hpd + 1e-9 && h <= hpd - cleanHrs + 1e-9) { nextDay(0); continue }
    out.set(n, d)
    t += h
    pending.splice(k, 1)
  }
  return out
}
