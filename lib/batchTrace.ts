// Batch Trace — the journey of one batch, step by step (pure; used by /api/batches/trace).
//   status   done / faulty / fob (the step's record) · here (current step) · pending
//   planned  the Date Calculator's date for the step (batch_date_plans)
//   late     done after the planned day, or still here after it (India dates); null = nothing to judge
//   machine  the machine that runs the step (lib/machineMap.ts) + its machine-sheet number
import { canonicalCode, dateColFor, sameCode } from '@/lib/processCodes'
import { routeOf } from '@/lib/datePlan'
import { batchMachineMap } from '@/lib/machineMap'
import { ymdIST, daysBetween } from '@/lib/istDate'

export interface TraceStep {
  code: string; name: string; status: 'done' | 'faulty' | 'fob' | 'here' | 'pending'
  planned: string; enter: string | null; doneAt: string | null; late: boolean | null; lateDays: number
  machine: { id: string; name: string } | null; no: number
}

export function traceSteps(batch: any, order: any, plan: any, procNames: Record<string, string>, machineNames: Record<string, string>, today: string): TraceStep[] {
  const route = routeOf(batch, order)
  const map = batchMachineMap(batch, order)
  const finished = batch?.status === 'done' || batch?.is_done
  return route.map((code, idx) => {
    const bp = (batch?.batch_processes || []).find((p: any) => sameCode(p.process_code, code))
    const enter = (Object.entries(batch?.fms_enter_at || {}).find(([k]) => sameCode(k, code))?.[1] as string | undefined)
      || (idx === 0 ? batch?.sent_at : undefined) || null
    const col = dateColFor(code)
    const planned = col && plan?.[col] ? String(plan[col]).slice(0, 10) : ''
    const here = sameCode(batch?.current_process, code) && !finished
    const status: TraceStep['status'] = bp?.status === 'done' ? 'done' : bp?.status === 'faulty' ? 'faulty' : bp?.status === 'fob' ? 'fob' : here ? 'here' : 'pending'
    const doneAt = bp?.done_at || null
    const doneDay = doneAt ? ymdIST(doneAt) : ''
    const judged = !!planned && (!!doneDay || status === 'here')
    const ref = doneDay || today
    const late = judged ? ref > planned : null
    const mid = map[canonicalCode(code)]
    return { code, name: procNames[code] || code, status, planned, enter, doneAt, late, lateDays: late ? Math.max(0, daysBetween(planned, ref)) : 0,
      machine: mid ? { id: mid, name: machineNames[mid] || 'Machine' } : null, no: parseInt(batch?.date_calc_plan?.byProcess?.[code], 10) || 0 }
  })
}

const LABEL: Record<string, string> = {
  split: 'Split', full_split: 'Split', repair_split: 'Repair split', repair_full_split: 'Repair split', batch_move: 'Sent to process', process_done: 'Step done',
  faulty_mark: 'Marked faulty', faulty_ok: 'Faulty → OK', faulty_reprocess: 'Faulty → reprocess', fob_create: 'FOB raised', fob_sent: 'FOB sent',
  fob_approved: 'FOB approved', fob_reprocess: 'FOB → reprocess', delete_batch: 'Batch deleted', sub_prod_no: 'Sub Prod No. changed', plan_numbers: 'Machine number set',
  route_change: 'Route changed', status_change: 'Status changed', edit: 'Edited', assign: 'Assigned', greige_open: 'Sent to Greige Open', greige_open_done: 'Greige Open done',
  mark_parameters_ok: 'Parameters OK', cancel: 'Cancelled', create: 'Created',
}
/** audit rows → readable lines (process codes shown by name) */
export function traceHistory(rows: any[], procNames: Record<string, string>) {
  const nm = (v: any) => v == null || v === '' ? '' : (procNames[String(v)] || String(v))
  return [...rows].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).map(h => ({
    at: h.created_at,
    label: LABEL[h.action] || String(h.action || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()),
    text: [[nm(h.old_value), nm(h.new_value)].filter(Boolean).join(' → '), h.note].filter(Boolean).join(' · '),
    by: h.username || '',
  }))
}
