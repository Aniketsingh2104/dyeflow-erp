// Machine Board — every machine side by side: what is still to run on each.
// A batch counts on a machine for each step of its route that runs there
// (lib/machineMap.ts batchMachineMap), until that step is done (lib/datePlan.ts stepDone).
//   n / kg     steps still to run (batch not finished, not waiting on Faulty / Repair, order not cancelled)
//   numbered   of those, with a machine-sheet number (date_calc_plan.byProcess)
//   running    the batch is at this step right now
//   late       numbered and its machine date (byProcessDates) is before today
//   next       the lowest number still to run
//   doneToday / done7   this machine's steps marked done today / in the last 7 days (India dates)
import { canonicalCode, sameCode } from '@/lib/processCodes'
import { routeOf, stepDone } from '@/lib/datePlan'
import { batchMachineMap } from '@/lib/machineMap'
import { isBatchFinished } from '@/lib/batchStatus'
import { sectionOf } from '@/lib/machineSections'
import { ymdIST, addDaysYMD } from '@/lib/istDate'

export interface BoardRow {
  id: string; name: string; section: string; capacity: number
  n: number; kg: number; numbered: number; running: number; late: number
  next: { no: number; batch: string; color: string; kg: number; dt: string } | null
  doneToday: number; done7: number
}

export function machineBoard(input: { machines: any[]; batches: any[]; orders: any[]; repairPending?: string[]; today: string }): BoardRow[] {
  const { today } = input
  const weekAgo = addDaysYMD(today, -6)
  const orderOf = new Map(input.orders.map(o => [o.id, o]))
  const repair = new Set(input.repairPending || [])
  const rows = new Map<string, BoardRow>()
  for (const m of input.machines) {
    if (m.is_active === false) continue
    rows.set(m.id, { id: m.id, name: m.name, section: sectionOf(m), capacity: Number(m.capacity) || 0,
      n: 0, kg: 0, numbered: 0, running: 0, late: 0, next: null, doneToday: 0, done7: 0 })
  }
  for (const b of input.batches) {
    const order = orderOf.get(b.order_id) || {}
    if (order.status === 'cancelled') continue
    const route = routeOf(b, order)
    const map = batchMachineMap(b, order)
    const open = !isBatchFinished(b) && !['repairing', 'faulty'].includes(String(b.status || '')) && !repair.has(b.id)
    for (const code of route) {
      const r = rows.get(map[code]); if (!r) continue
      const bp = (b.batch_processes || []).find((x: any) => canonicalCode(x.process_code) === code)
      if (bp?.status === 'done' && bp.done_at) {
        const d = ymdIST(bp.done_at)
        if (d === today) r.doneToday++
        if (d >= weekAgo) r.done7++
      }
      if (!open || stepDone(b, route, code)) continue
      const kg = parseFloat(b.kg) || 0
      r.n++; r.kg += kg
      if (b.status === 'in-process' && sameCode(b.current_process, code)) r.running++
      const no = parseInt(b.date_calc_plan?.byProcess?.[code], 10) || 0
      if (no > 0) {
        r.numbered++
        const dt = String(b.date_calc_plan?.byProcessDates?.[code] || '').slice(0, 10)
        if (dt && dt < today) r.late++
        if (!r.next || no < r.next.no) r.next = { no, batch: b.batch_id, color: order.color || '', kg, dt }
      }
    }
  }
  for (const r of rows.values()) r.kg = Math.round(r.kg)
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
}
