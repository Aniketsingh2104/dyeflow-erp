// FMS Overview — one row per process with the SAME rules as that process's FMS
// sheet (app/fms/[process]/page.tsx), plus a first row for batches not started yet.
//   running    at this step now (current process), step not done / faulty / FOB, not faulty, not on hold
//   late       running, step pending, the Date Calculator's date for this step is before today
//   dueToday   running, that date is today
//   noDate     running, step pending, no Date Calculator date → Done / Faulty / FOB locked
//   coming     running at the step just before this one in its route (not on hold, not faulty)
//   hold       here or coming, but the order or the batch is on hold
//   oldestDays days since the oldest running / held batch reached this step (fms_enter_at, else sent_at …)
//   doneToday / done7   steps marked done here today / in the last 7 days (India dates)
//   faulty / fob        open Faulty records / FOB waiting for a decision at this process
// first: batches still 'pending' (First Process), not an unsplit repair, order not cancelled.
import { canonicalCode, dateColFor, sameCode } from '@/lib/processCodes'
import { routeOf } from '@/lib/datePlan'
import { ymdIST, addDaysYMD } from '@/lib/istDate'

export interface OvProc { code: string; name: string; display_order?: number | null; is_enabled?: boolean | null }
export interface OvRow {
  code: string; name: string; order: number
  running: number; kg: number; late: number; dueToday: number; noDate: number
  coming: number; hold: number; oldestDays: number | null; doneToday: number; done7: number; faulty: number; fob: number
}
export interface OvFirst { waiting: number; kg: number; late: number; dueToday: number; noDate: number; oldestDays: number | null }

const DONE_STEP = ['done', 'faulty', 'fob']
const days = (from: string | null | undefined, now: number) => {
  if (!from) return null
  const t = new Date(from).getTime()
  return isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 86400000))
}
const planOf = (plan: any, code: string) => {
  const col = dateColFor(code)
  return col && plan?.[col] ? String(plan[col]).slice(0, 10) : ''
}

export function fmsOverview(input: {
  procs: OvProc[]; batches: any[]; orders: any[]; plans: any[]; faulty: any[]; fob: any[]; repairPending?: string[]
  today: string; now: number
}): { rows: OvRow[]; first: OvFirst } {
  const { today, now } = input
  const weekAgo = addDaysYMD(today, -6)
  const orderOf = new Map(input.orders.map(o => [o.id, o]))
  const planOfBatch = new Map(input.plans.map(p => [p.batch_id, p]))
  const repair = new Set(input.repairPending || [])
  const fobOpen = new Set(input.fob.filter(f => ['open', 'sent'].includes(f.status || 'open')).map(f => `${f.batch_id}__${canonicalCode(f.process_code)}`))
  const procs = input.procs.filter(p => p.is_enabled !== false)
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
  const batches = input.batches.filter(b => orderOf.get(b.order_id)?.status !== 'cancelled')

  const rows: OvRow[] = procs.map((p, i) => {
    const code = canonicalCode(p.code)
    const r: OvRow = { code: p.code, name: p.name || p.code, order: i + 1, running: 0, kg: 0, late: 0, dueToday: 0, noDate: 0,
      coming: 0, hold: 0, oldestDays: null, doneToday: 0, done7: 0, faulty: 0, fob: 0 }
    for (const b of batches) {
      const order = orderOf.get(b.order_id) || {}
      const route = routeOf(b, order)
      const idx = route.findIndex(c => sameCode(c, code))
      const bp = (b.batch_processes || []).find((x: any) => sameCode(x.process_code, code))
      const st = bp?.status || 'pending'
      if (st === 'done' && bp?.done_at) {
        const d = ymdIST(bp.done_at)
        if (d === today) r.doneToday++
        if (d >= weekAgo) r.done7++
      }
      const isActive = sameCode(b.current_process, code)
      const doneHere = DONE_STEP.includes(st)
      const hasFob = fobOpen.has(`${b.id}__${code}`)
      const held = order.status === 'hold' || b.status === 'hold'
      const fault = st === 'faulty' || hasFob || (b.is_faulty && isActive)
      const coming = !isActive && !doneHere && idx > 0 && b.status === 'in-process' && !b.is_faulty && sameCode(b.current_process, route[idx - 1])
      if (isActive && !doneHere && !fault) {
        const enter = (b.fms_enter_at && typeof b.fms_enter_at === 'object')
          ? (b.fms_enter_at[p.code] || Object.entries(b.fms_enter_at).find(([k]) => sameCode(k, code))?.[1]) : null
        const age = days((enter as string) || b.sent_at || b.updated_at || b.created_at, now)
        if (age !== null && (r.oldestDays === null || age > r.oldestDays)) r.oldestDays = age
        if (held) { r.hold++; continue }
        const planned = planOf(planOfBatch.get(b.id), code)
        if (st === 'pending' && !planned) r.noDate++
        r.running++
        r.kg += parseFloat(b.kg) || 0
        if (st === 'pending' && planned && planned < today) r.late++
        if (planned === today) r.dueToday++
      } else if (coming) {
        if (held) r.hold++; else r.coming++
      }
    }
    r.kg = Math.round(r.kg)
    r.faulty = input.faulty.filter(f => sameCode(f.process_code, code) && (f.status || 'open') === 'open').length
    r.fob = input.fob.filter(f => sameCode(f.process_code, code) && ['open', 'sent'].includes(f.status || 'open')).length
    return r
  })

  const first: OvFirst = { waiting: 0, kg: 0, late: 0, dueToday: 0, noDate: 0, oldestDays: null }
  for (const b of batches) {
    if (b.status !== 'pending' || repair.has(b.id)) continue
    first.waiting++
    first.kg += parseFloat(b.kg) || 0
    const route = routeOf(b, orderOf.get(b.order_id) || {})
    const planned = route[0] ? planOf(planOfBatch.get(b.id), route[0]) : ''
    if (!planned) first.noDate++
    else if (planned < today) first.late++
    else if (planned === today) first.dueToday++
    const age = days(b.created_at, now)
    if (age !== null && (first.oldestDays === null || age > first.oldestDays)) first.oldestDays = age
  }
  first.kg = Math.round(first.kg)
  return { rows, first }
}
