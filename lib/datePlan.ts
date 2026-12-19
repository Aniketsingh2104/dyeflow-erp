/**
 * lib/datePlan.ts — machine-sheet ready dates and the Date Calculator plan
 * (safe for server and browser; no database calls).
 *
 *  processDaysFrom  Process Days box (settings 'processDurations') → days / kg-per-day per step
 *  readyDate        the earliest day a batch can be at a machine step: today (or the
 *                   order date, if later) + the Process Days of the earlier steps not done yet
 *  planBatch        the Date Calculator plan of one batch:
 *                     on hold                          → no dates
 *                     machine step(s), all numbered    → each machine step = its machine-sheet
 *                                                        date; steps before: back from it (not
 *                                                        before today); after: forward
 *                     machine step without a number    → no dates ("waiting for machine number")
 *                     no machine step                  → forward from the order date
 *                     repair batch                     → Dispatch = out of Repairing + 5 / 3 days
 *                   Locked (typed) dates are kept.
 *  planReasons      why a plan needs an update (machine date moved, machine changed, …)
 */
import { canonicalCode } from '@/lib/processCodes'
import { addWorkingDays } from '@/lib/workdays'
import { MACHINE_REQUIRED } from '@/lib/machineMap'

export const MACHINE_STEPS = MACHINE_REQUIRED   // S, D, S2, Add, Lev, Fix, Wash, Rc
export const isMachineStep = (c: string) => MACHINE_STEPS.includes(canonicalCode(c))

export interface DayMaps { dayMap: Record<string, number>; capMap: Record<string, number> }

/** Process Days box → { dayMap: code → days (≥ 1, default 1), capMap: code → kg per day } */
export function processDaysFrom(durations: any): DayMaps {
  const dayMap: Record<string, number> = {}
  const capMap: Record<string, number> = {}
  for (const d of Array.isArray(durations) ? durations : []) {
    const code = canonicalCode(d?.code)
    if (!code) continue
    const days = Math.round(parseFloat(d.days))
    if (days >= 1) dayMap[code] = days
    const cap = parseFloat(d.capacity)
    if (cap > 0) capMap[code] = cap
  }
  return { dayMap, capMap }
}
export const daysOf = (code: string, dayMap: Record<string, number>) => dayMap[canonicalCode(code)] || 1

/** the batch's route in standard codes, each once (Packing / Dispatch included when there) */
export function routeOf(batch: any, order: any): string[] {
  const r: any[] = (batch?.process_route?.length ? batch.process_route : order?.process_route) || []
  return [...new Set(r.map(c => canonicalCode(String(c))).filter(Boolean))]
}

/** has the batch finished this step? (✓ Done, a FOB raised after it, or the batch is past it) */
export function stepDone(batch: any, route: string[], code: string): boolean {
  const c = canonicalCode(code)
  if (batch?.status === 'done' || batch?.is_done) return true
  if ((batch?.batch_processes || []).some((bp: any) => canonicalCode(bp.process_code) === c && (bp.status === 'done' || bp.status === 'fob' || bp.status === 'faulty'))) return true
  const cur = batch?.current_process ? route.indexOf(canonicalCode(batch.current_process)) : -1
  const i = route.indexOf(c)
  return cur >= 0 && i >= 0 && i < cur
}

/**
 * Earliest day the batch can be at `code`: the earlier steps not done yet,
 * counted the Date Calculator way (first step = start + its days, each next
 * step = the one before + that one's days), from today or the order date if
 * later. Nothing before → today.
 */
export function readyDate(batch: any, order: any, code: string, dayMap: Record<string, number>,
  holidaySet: Set<string>, today: string): { date: string; after: string[] } {
  const route = routeOf(batch, order)
  const k = route.indexOf(canonicalCode(code))
  const after = k > 0 ? route.slice(0, k).filter(c => !stepDone(batch, route, c)) : []
  if (!after.length) return { date: today, after }
  const od = order?.created_at ? ymdIndia(order.created_at) : ''
  const start = od && od > today ? od : today
  const n = daysOf(after[0], dayMap) + after.reduce((t, c) => t + daysOf(c, dayMap), 0)
  return { date: addWorkingDays(start, n, holidaySet), after }
}

/** India date of a timestamp */
export function ymdIndia(ts: any): string {
  const d = new Date(ts)
  if (isNaN(d.getTime())) return String(ts || '').slice(0, 10)
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

// ── Date Calculator plan ─────────────────────────────────────────────────────
export interface MachineStep { code: string; machine: string | null; num: number | null; date: string | null }
export interface PlanInput {
  route: string[]                 // standard codes, incl. Packing / Dispatch (Final Dispatch is added)
  machineSteps: MachineStep[]     // the machine steps of the route that have a machine
  orderDate: string               // YYYY-MM-DD
  repairStart: string             // '' = not a repair batch
  hold: boolean
  locks: Record<string, string>   // typed dates, kept (not on machine steps)
  done?: Record<string, string>   // steps already done → the day they were done
}
export type PlanStatus = 'planned' | 'waiting' | 'hold' | 'skip'
export interface PlanResult { status: PlanStatus; dates: Record<string, string>; src: PlanSource | null }
/** what a plan was made from — compared later to show "needs update" */
export interface PlanSource { route: string; m: Record<string, string> }   // m: code → "machineId|YYYY-MM-DD"
export interface RepairRules { repairMachineDays: number; repairNoMachineDays: number }

export const withFinal = (route: string[]) => route.some(c => c === 'FinalDispatch') ? route : [...route, 'FinalDispatch']

/** kg already planned per step per day (capacity) — shared by all rows of one Generate */
export type LoadMap = Record<string, Record<string, number>>
export function addLoad(load: LoadMap, dates: Record<string, string>, kg: number) {
  for (const [c, d] of Object.entries(dates)) if (d) { (load[c] ||= {}); load[c][d] = (load[c][d] || 0) + kg }
}

const next = (d: string, n: number, hs: Set<string>) => addWorkingDays(d, Math.max(1, n), hs)
function prev(d: string, n: number, hs: Set<string>): string {
  let cur = d
  for (let i = 0; i < Math.max(1, n); i++) {
    let x = shift(cur, -1)
    for (let g = 0; hs.has(x) && g < 400; g++) x = shift(x, -1)
    cur = x
  }
  return cur
}
const shift = (ymd: string, days: number) => { const t = Date.parse(ymd + 'T00:00:00Z') + days * 86400000; return new Date(t).toISOString().slice(0, 10) }

/** first day ≥ d (forward) / ≤ d (back) with room for kg at this step; no capacity set → d */
function fit(code: string, d: string, kg: number, caps: Record<string, number>, load: LoadMap, hs: Set<string>, back = false, floor = ''): string {
  let cur = d
  for (let g = 0; hs.has(cur) && g < 400; g++) cur = shift(cur, back ? -1 : 1)
  const cap = caps[code]
  if (!cap || kg <= 0) return cur
  const l = (load[code] ||= {})
  for (let i = 0; i < 730; i++) {
    if (back && floor && cur < floor) return floor
    if (!hs.has(cur) && (l[cur] || 0) + kg <= cap + 0.001) return cur
    cur = shift(cur, back ? -1 : 1)
  }
  return d
}

export function planBatch(inp: PlanInput, kg: number, maps: DayMaps, holidaySet: Set<string>, today: string,
  rules: RepairRules, load: LoadMap = {}): PlanResult {
  const { dayMap, capMap } = maps
  if (inp.hold) return { status: 'hold', dates: {}, src: null }
  const full = withFinal(inp.route.filter(Boolean))
  if (!full.length || full.length === 1) return { status: 'skip', dates: {}, src: null }
  const steps = inp.machineSteps.filter(m => full.includes(m.code))
  const src: PlanSource = { route: inp.route.join('/'), m: {} }
  for (const m of steps) src.m[m.code] = `${m.machine || ''}|${m.date || ''}`
  const planned: Record<string, string> = {}
  const fixedDay = (c: string) => steps.find(s => s.code === c && s.date && s.num)?.date || ''
  const done = (dates: Record<string, string>): PlanResult => {
    // steps already done keep the day they were done; the steps after the last
    // one are not before today (a machine step keeps its machine-sheet date)
    const dn = inp.done || {}
    const last = full.reduce((m, c, i) => (dn[c] ? i : m), -1)
    if (last >= 0) {
      for (let i = 0; i <= last; i++) if (dn[full[i]]) dates[full[i]] = dn[full[i]]
      for (let i = last + 1; i < full.length; i++) {
        const c = full[i]
        if (dn[c] || fixedDay(c)) continue
        let min = i === last + 1 ? today : next(dates[full[i - 1]], daysOf(full[i - 1], dayMap), holidaySet)
        for (let g = 0; holidaySet.has(min) && g < 400; g++) min = shift(min, 1)
        if (!dates[c] || dates[c] < min) dates[c] = min
      }
    }
    // typed dates are kept — but never on a machine step (its date is the machine sheet's, by hours per day)
    for (const [c, d] of Object.entries(inp.locks || {})) if (d && full.includes(c) && !isMachineStep(c)) dates[c] = d
    addLoad(load, dates, kg)
    return { status: 'planned', dates, src }
  }

  // repair batch — Dispatch = the day it came out of Repairing + N working days
  if (inp.repairStart) {
    const n = Math.max(1, steps.length || full.some(isMachineStep) ? rules.repairMachineDays : rules.repairNoMachineDays)
    const due = next(inp.repairStart, n, holidaySet)
    const di = full.indexOf('Dispatch')
    if (di < 0) return { status: 'skip', dates: {}, src: null }
    planned.Dispatch = due
    for (let i = di - 1; i >= 0; i--) {
      const d = prev(planned[full[i + 1]], daysOf(full[i], dayMap), holidaySet)
      planned[full[i]] = d < inp.repairStart ? inp.repairStart : d
    }
    for (let i = di + 1; i < full.length; i++) planned[full[i]] = next(planned[full[i - 1]], daysOf(full[i - 1], dayMap), holidaySet)
    // a machine date on/after the repair day fills its step; the steps after it move later if needed
    for (let i = 0; i < full.length; i++) {
      const m = steps.find(s => s.code === full[i])
      if (!m?.date || m.date < inp.repairStart) continue
      planned[full[i]] = m.date
      for (let j = i + 1; j < full.length; j++) {
        const min = next(planned[full[j - 1]], daysOf(full[j - 1], dayMap), holidaySet)
        if (planned[full[j]] < min) planned[full[j]] = min
      }
    }
    return done(planned)
  }

  // machine step(s): every one needs its machine-sheet date (= numbered)
  if (steps.length) {
    if (steps.some(s => !s.num || !s.date)) return { status: 'waiting', dates: {}, src: null }
    const fixed: Record<string, string> = {}
    for (const s of steps) fixed[s.code] = s.date!
    const first = full.findIndex(c => fixed[c])
    // forward through the route: machine steps keep their date, others = step before + its days
    for (let i = first; i < full.length; i++) {
      const c = full[i]
      if (fixed[c]) { planned[c] = fixed[c]; continue }
      const want = next(planned[full[i - 1]], daysOf(full[i - 1], dayMap), holidaySet)
      planned[c] = fit(c, want, kg, capMap, load, holidaySet)
    }
    // backward from the first machine step: each step = the one after − its own days, not before today
    for (let i = first - 1; i >= 0; i--) {
      const c = full[i]
      let d = prev(planned[full[i + 1]], daysOf(c, dayMap), holidaySet)
      if (d < today) d = today
      planned[c] = fit(c, d, kg, capMap, load, holidaySet, true, today)
    }
    return done(planned)
  }

  // no machine step — forward from the order date
  if (!inp.orderDate) return { status: 'skip', dates: {}, src: null }
  let cur = inp.orderDate
  for (let i = 0; i < full.length; i++) {
    const c = full[i]
    cur = next(cur, i === 0 ? daysOf(c, dayMap) : daysOf(full[i - 1], dayMap), holidaySet)
    cur = fit(c, cur, kg, capMap, load, holidaySet)
    planned[c] = cur
  }
  return done(planned)
}

/**
 * Why a saved plan no longer matches the batch (empty = fine). `src` = what
 * the plan was made from; `now` = the route and machine steps today.
 */
export function planReasons(src: PlanSource | null | undefined, route: string[], steps: MachineStep[],
  name: (code: string) => string, machineName: (id: string) => string): string[] {
  if (!src) return []
  const out: string[] = []
  if (src.route !== route.join('/')) return ['Route changed']
  const ddmm = (d: string) => d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '—'
  for (const s of steps) {
    const [m0, d0] = String(src.m[s.code] || '|').split('|')
    if (!s.num || !s.date) { out.push(`${name(s.code)} number removed${m0 ? ` on ${machineName(m0)}` : ''}`); continue }
    if (m0 && s.machine && m0 !== s.machine) out.push(`${name(s.code)} machine changed: ${machineName(m0)} → ${machineName(s.machine)}`)
    else if (d0 !== s.date) out.push(`${name(s.code)} date moved ${ddmm(d0)} → ${ddmm(s.date)}${s.machine ? ` (${machineName(s.machine)} #${s.num})` : ''}`)
  }
  for (const c of Object.keys(src.m)) if (!steps.some(s => s.code === c)) out.push(`${name(c)} no longer on a machine`)
  return out
}
