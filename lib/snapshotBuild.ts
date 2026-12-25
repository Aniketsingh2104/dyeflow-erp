// The factory snapshot the AI Assistant's lists run on (lib/reportQueries.ts):
// orders with their batches inline, FOB and faulty records, machines,
// supervisors and the process list. Pure — /api/snapshot loads the rows and
// calls this; tested through tests/reportQueries.test.ts.
//   dispatch date  = the Date Calculator's Final Dispatch (then Dispatch) —
//                    the same date Splitted Orders shows in DELIVERY
//   batch machine  = the batch's own machine (the order's as a fallback)
import { DATE_COL } from './processCodes'
import { isBatchFinished } from './batchStatus'

export interface SnapshotRaw {
  orders: any[]; batches: any[]; machines: any[]; supervisors: any[]
  fob: any[]; faulty: any[]; procs: any[]; plans: any[]
}

export function buildSnapshot(raw: SnapshotRaw) {
  const { orders, batches, machines, supervisors, procs } = raw
  const orderById: Record<string, any> = {}; for (const o of orders) orderById[o.id] = o
  const batchById: Record<string, any> = {}; for (const b of batches) batchById[b.id] = b
  const procName: Record<string, string> = {}; for (const p of procs) procName[p.code] = p.name
  const machineName: Record<string, string> = {}; for (const m of machines) machineName[m.id] = m.name

  // latest Date Calculator date of each step over the order's batches
  const plannedByOrder: Record<string, Record<string, string>> = {}
  for (const dp of raw.plans || []) {
    const b = batchById[dp.batch_id]; if (!b) continue
    const pd = (plannedByOrder[b.order_id] ||= {})
    for (const [code, col] of Object.entries(DATE_COL)) {
      const v = dp[col] ? String(dp[col]).slice(0, 10) : ''
      if (v && (!pd[code] || v > pd[code])) pd[code] = v
    }
  }

  const batchesByOrder: Record<string, any[]> = {}
  for (const b of batches) {
    (batchesByOrder[b.order_id] ||= []).push({
      batchId: b.batch_id, subProdNo: b.sub_prod_no || '', kg: b.kg, status: b.status,
      fmsCurrentProcess: b.current_process, fmsDone: isBatchFinished(b),
      fmsEnterAt: b.fms_enter_at || {}, isFaulty: b.is_faulty,
      machine: b.machines?.name || machineName[b.machine_id] || '', updatedAt: b.updated_at,
    })
  }

  const shapedOrders = orders.map(o => {
    const plannedDates = { ...(o.planned_dates || {}), ...(plannedByOrder[o.id] || {}) }
    const splits = batchesByOrder[o.id] || []
    return {
      id: o.id, orderNumber: o.order_number, party: o.party, article: o.article, color: o.color, qtyKg: o.qty_kg,
      status: o.status, supervisor: o.supervisors?.name || '',
      machine: o.machines?.name || machineName[o.machine_id] || splits.find(s => s.machine)?.machine || '',
      processRoute: o.process_route || [], plannedDates,
      dispatchDate: String(plannedDates.FinalDispatch || plannedDates.Dispatch || '').slice(0, 10),
      holdReason: o.hold_reason || '', timestamp: o.created_at, splits,
    }
  })

  const common = (r: any) => {
    const b = batchById[r.batch_id] || {}
    const o = orderById[r.order_id || b.order_id] || {}
    return {
      id: r.id, status: r.status, batchId: b.batch_id || '-', subProdNo: b.sub_prod_no || '',
      orderNo: r.order_number || o.order_number || '-', party: r.party || o.party || '-', article: o.article || '-', color: r.color || o.color || '-',
      processCode: r.process_code || '', processName: procName[r.process_code] || r.process_code || '',
      createdAt: r.created_at, reason: r.notes || '', remarks: r.notes || '',
    }
  }
  return {
    orders: shapedOrders,
    machines: machines.map(m => ({ id: m.id, name: m.name, capacity: m.capacity, status: m.status })),
    supervisors: supervisors.map(s => ({ id: s.id, name: s.name })),
    processList: procs.map(p => ({ code: p.code, name: p.name, enabled: p.is_enabled, order: p.display_order, defaultDays: p.default_days })),
    fobRecords: (raw.fob || []).map(r => ({
      ...common(r), type: r.fob_type || '', qtyKg: r.fob_kg,
      fobSent: !!r.sent_at || ['sent', 'approved'].includes(r.status), fobSentAt: r.sent_at || '',
      fobApproved: r.status === 'approved', fobApprovedAt: r.approved_at || '',
      fobReprocess: r.status === 'repairing', fobReprocessAt: r.status === 'repairing' ? (r.updated_at || r.created_at) : '',
    })),
    faultyRecords: (raw.faulty || []).map(r => ({
      ...common(r), faultyType: r.faulty_type || '', quantity: r.faulty_kg, date: r.created_at,
      ifOk: r.if_ok === true || r.status === 'resolved', reprocess: r.status === 'repairing', resolvedAt: r.resolved_at || '',
    })),
  }
}
