// ─────────────────────────────────────────────────────────────────────────────
// DyeFlow Report Query Library
// Pre-written, verified query functions for every report type.
// The AI picks the right function + parameters instead of writing raw code.
//
// Each function gets the snapshot from /api/snapshot (lib/snapshotBuild.ts).
// Rules: done and cancelled orders are not pending · dispatch date = the Date
// Calculator's Final Dispatch · machine = the batch's own machine.
// REPORT_LIST (bottom) is the list the AI Assistant page shows as buttons.
// ─────────────────────────────────────────────────────────────────────────────
import { daysUntil as daysUntilIST } from '@/lib/istDate'

export interface ReportResult {
  title: string
  subtitle?: string
  columns: string[]
  rows: (string | number)[][]
  summary?: string
  totalRows: number
  generatedAt: string
}

export interface DbSnapshot {
  orders:         any[]
  fobRecords:     any[]
  faultyRecords:  any[]
  machines:       any[]
  supervisors:    any[]
  processList:    any[]
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmtDate(s: string) {
  if (!s) return '-'
  try { return new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) } catch { return s }
}

function fmtDT(s: string) {
  if (!s) return '-'
  try { return new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return s }
}

// whole days counted on India dates (an order due today is 0, not -1)
function daysSince(d: string): number {
  const n = daysUntilIST(d)
  return isNaN(n) ? 0 : -n
}

function daysUntil(d: string): number {
  const n = daysUntilIST(d)
  return isNaN(n) ? 999 : n
}

/** Fallback: read from localStorage when no injected db is available */
function getLocalDb(): DbSnapshot {
  // (the old browser copy of the database is gone — callers pass the
  // snapshot from /api/snapshot)
  return emptyDb()
}

function emptyDb(): DbSnapshot {
  return { orders: [], fobRecords: [], faultyRecords: [], machines: [], supervisors: [], processList: [] }
}

function getProcName(code: string, processList: any[]): string {
  const p = processList.find((x: any) => x.code === code)
  return p ? p.name : code
}

/** Get all batches joined with their parent order — works with both old and new schema */
function getAllBatches(db: DbSnapshot): any[] {
  const result: any[] = []
  for (const order of db.orders) {
    for (const batch of (order.splits || [])) {
      result.push({ ...batch, _order: order })
    }
  }
  return result
}

const now = () => new Date().toISOString()
/** the order's dispatch date: the Date Calculator's Final Dispatch (lib/snapshotBuild.ts) */
const disp = (o: any): string => o?.dispatchDate || (o?.plannedDates || {})['FinalDispatch'] || (o?.plannedDates || {})['Dispatch'] || ''
/** done or cancelled — not pending work */
const closed = (o: any) => o?.status === 'done' || o?.status === 'cancelled'

// ─────────────────────────────────────────────────────────────────────────────
// QUERY LIBRARY
// Each fn receives (params, db) — db defaults to localStorage fallback.
// ─────────────────────────────────────────────────────────────────────────────

type QueryFn = (params: any, db?: DbSnapshot) => ReportResult

export const QUERY_LIBRARY: Record<string, QueryFn> = {

  // ── 1. Batches at a specific FMS process ──────────────────────────────────
  batchesAtProcess: ({ processCode, processName }, db = getLocalDb()) => {
    const batches = getAllBatches(db)
    const found = batches.filter(b =>
      b.fmsCurrentProcess === processCode && !b.fmsDone && !closed(b._order)
    )
    const rows = found.map(b => {
      const o = b._order
      const enteredAt = (b.fmsEnterAt || {})[processCode] || ''
      const plannedDate = (o.plannedDates || {})[processCode] || disp(o)
      return [
        b.batchId || '-', b.subProdNo || '-', o.orderNumber || '-', o.party || '-', o.article || '-',
        o.color || '-', String(b.kg || '-'), o.supervisor || '-', b.machine || o.machine || '-',
        fmtDate(plannedDate), enteredAt ? daysSince(enteredAt) + ' days' : '-',
      ]
    })
    return {
      title: `Batches at ${processName || processCode}`,
      subtitle: `Active batches currently at ${processName || processCode}`,
      columns: ['Batch ID', 'Sub Prod No.', 'Order #', 'Party', 'Article', 'Color', 'Kg', 'Supervisor', 'Machine', 'Planned Date', 'Time Here'],
      rows, summary: `${found.length} batch(es) at ${processName || processCode}`,
      totalRows: found.length, generatedAt: now(),
    }
  },

  // ── 2. Batches stuck at a process for more than N days ────────────────────
  batchesStuckAtProcess: ({ processCode, processName, days }, db = getLocalDb()) => {
    const batches = getAllBatches(db)
    const found = batches.filter(b => {
      if (b.fmsCurrentProcess !== processCode || b.fmsDone || closed(b._order)) return false
      const enteredAt = (b.fmsEnterAt || {})[processCode] || ''
      return enteredAt ? daysSince(enteredAt) > days : false
    }).sort((a, b) => daysSince((b.fmsEnterAt || {})[processCode] || '') - daysSince((a.fmsEnterAt || {})[processCode] || ''))
    const rows = found.map(b => {
      const o = b._order
      const stuck = daysSince((b.fmsEnterAt || {})[processCode] || '')
      return [
        b.batchId || '-', b.subProdNo || '-', o.orderNumber || '-', o.party || '-', o.article || '-',
        o.color || '-', String(b.kg || '-'), o.supervisor || '-',
        fmtDT((b.fmsEnterAt || {})[processCode] || ''), stuck + ' days',
      ]
    })
    return {
      title: `Batches Stuck at ${processName || processCode} > ${days} Days`,
      columns: ['Batch ID', 'Sub Prod No.', 'Order #', 'Party', 'Article', 'Color', 'Kg', 'Supervisor', 'Entered At', 'Days Stuck'],
      rows, summary: `${found.length} batch(es) stuck over ${days} days`,
      totalRows: found.length, generatedAt: now(),
    }
  },

  // ── 3. FOB pending approval ───────────────────────────────────────────────
  fobPendingApproval: ({ minDays = 0 }, db = getLocalDb()) => {
    const records = (db.fobRecords || [])
      .filter((r: any) => !r.fobApproved && !r.fobReprocess && (minDays <= 0 || daysSince(r.fobSentAt || r.createdAt) >= minDays))
      .sort((a: any, b: any) => daysSince(b.fobSentAt || b.createdAt) - daysSince(a.fobSentAt || a.createdAt))
    const rows = records.map((r: any) => [
      r.batchId || '-', r.subProdNo || '-', r.orderNo || '-', r.party || '-', r.article || '-',
      r.processName || r.processCode || '-', String(r.qtyKg || '-'),
      r.fobSent ? fmtDate(r.fobSentAt || '') : 'Not Sent',
      r.fobSent ? daysSince(r.fobSentAt || r.createdAt) + ' days' : '-',
      r.reason || '-',
    ])
    return {
      title: `FOB Approval Pending${minDays > 0 ? ` > ${minDays} Days` : ''}`,
      columns: ['Batch ID', 'Sub Prod No.', 'Order #', 'Party', 'Article', 'Process', 'Qty Kg', 'FOB Sent On', 'Waiting', 'Reason'],
      rows, summary: `${records.length} FOB record(s) pending approval`,
      totalRows: records.length, generatedAt: now(),
    }
  },

  // ── 4. FOB not yet sent ───────────────────────────────────────────────────
  fobNotSent: (_p, db = getLocalDb()) => {
    const records = (db.fobRecords || [])
      .filter((r: any) => !r.fobSent && r.status === 'open')
      .sort((a: any, b: any) => daysSince(b.createdAt) - daysSince(a.createdAt))
    const rows = records.map((r: any) => [
      r.batchId || '-', r.subProdNo || '-', r.orderNo || '-', r.party || '-', r.article || '-',
      r.processName || r.processCode || '-', String(r.qtyKg || '-'),
      fmtDate(r.createdAt), daysSince(r.createdAt) + ' days', r.reason || '-',
    ])
    return {
      title: 'FOB Not Yet Sent',
      columns: ['Batch ID', 'Sub Prod No.', 'Order #', 'Party', 'Article', 'Process', 'Qty Kg', 'Raised On', 'Pending Days', 'Reason'],
      rows, summary: `${records.length} FOB record(s) not yet sent`,
      totalRows: records.length, generatedAt: now(),
    }
  },

  // ── 5. FOB all open ───────────────────────────────────────────────────────
  fobAllOpen: ({ type }, db = getLocalDb()) => {
    // not approved yet (open, sample sent, or in reprocess)
    let records = (db.fobRecords || []).filter((r: any) => !r.fobApproved)
    if (type) records = records.filter((r: any) => r.type === type)
    records.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    const rows = records.map((r: any) => [
      r.batchId || '-', r.subProdNo || '-', r.orderNo || '-', r.party || '-', r.article || '-', r.color || '-',
      r.processName || r.processCode || '-', String(r.qtyKg || '-'), fmtDate(r.createdAt),
      r.fobSent ? '✓' : '✗', r.fobApproved ? '✓' : '✗', r.fobReprocess ? '✓' : '✗', r.reason || '-',
    ])
    return {
      title: `Open FOB Records${type ? ` — ${type}` : ''}`,
      columns: ['Batch ID', 'Sub Prod No.', 'Order #', 'Party', 'Article', 'Color', 'Process', 'Qty Kg', 'Date', 'Sent', 'Approved', 'Reprocess', 'Reason'],
      rows, summary: `${records.length} open FOB record(s)`,
      totalRows: records.length, generatedAt: now(),
    }
  },

  // ── 6. Faulty batches open > N days ──────────────────────────────────────
  faultyOpenMoreThan: ({ days }, db = getLocalDb()) => {
    const records = (db.faultyRecords || [])
      .filter((r: any) => r.status === 'open' && !r.ifOk && !r.reprocess && daysSince(r.date) >= days)
      .sort((a: any, b: any) => daysSince(b.date) - daysSince(a.date))
    const rows = records.map((r: any) => [
      r.batchId || '-', r.subProdNo || '-', r.orderNo || '-', r.party || '-', r.faultyType || '-',
      String(r.quantity || '-'), fmtDate(r.date), daysSince(r.date) + ' days', r.remarks || '-',
    ])
    return {
      title: `Faulty Batches Open > ${days} Days`,
      columns: ['Batch ID', 'Sub Prod No.', 'Order #', 'Party', 'Faulty Type', 'Qty Kg', 'Marked On', 'Open For', 'Remarks'],
      rows, summary: `${records.length} faulty batch(es) open over ${days} days`,
      totalRows: records.length, generatedAt: now(),
    }
  },

  // ── 7. Orders due in next N days ──────────────────────────────────────────
  ordersDueInDays: ({ days }, db = getLocalDb()) => {
    const orders = (db.orders || [])
      .filter((o: any) => {
        if (closed(o) || o.status === 'hold') return false
        const d = disp(o)
        const du = daysUntil(d)
        return d && du >= 0 && du <= days
      })
      .sort((a: any, b: any) => daysUntil(disp(a)) - daysUntil(disp(b)))
    const rows = orders.map((o: any) => [
      o.orderNumber || '-', o.party || '-', o.article || '-', o.color || '-',
      String(o.qtyKg || '-'), o.status || '-', o.supervisor || '-', o.machine || '-',
      fmtDate(disp(o)),
      daysUntil(disp(o)) + ' days',
    ])
    return {
      title: `Orders Due in Next ${days} Days`,
      columns: ['Order #', 'Party', 'Article', 'Color', 'Qty Kg', 'Status', 'Supervisor', 'Machine', 'Dispatch Date', 'Days Left'],
      rows, summary: `${orders.length} order(s) due within ${days} days`,
      totalRows: orders.length, generatedAt: now(),
    }
  },

  // ── 8. Overdue orders ─────────────────────────────────────────────────────
  overdueOrders: ({ groupBy }, db = getLocalDb()) => {
    const orders = (db.orders || []).filter((o: any) => {
      if (closed(o)) return false
      const d = disp(o)
      return d && daysUntil(d) < 0
    }).sort((a: any, b: any) => daysUntil(disp(a)) - daysUntil(disp(b)))

    if (groupBy) {
      const groups: Record<string, number> = {}
      orders.forEach((o: any) => { const key = o[groupBy] || 'Unknown'; groups[key] = (groups[key] || 0) + 1 })
      const rows = Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([key, count]) => [key, count])
      return {
        title: `Overdue Orders by ${groupBy}`,
        columns: [groupBy.charAt(0).toUpperCase() + groupBy.slice(1), 'Overdue Count'],
        rows, summary: `${orders.length} overdue order(s) across ${rows.length} ${groupBy}(s)`,
        totalRows: rows.length, generatedAt: now(),
      }
    }

    const rows = orders.map((o: any) => [
      o.orderNumber || '-', o.party || '-', o.article || '-', o.color || '-',
      String(o.qtyKg || '-'), o.status || '-', o.supervisor || '-', o.machine || '-',
      fmtDate(disp(o)),
      Math.abs(daysUntil(disp(o))) + ' days overdue',
    ])
    return {
      title: 'Overdue Orders',
      columns: ['Order #', 'Party', 'Article', 'Color', 'Qty Kg', 'Status', 'Supervisor', 'Machine', 'Dispatch Date', 'Overdue By'],
      rows, summary: `${orders.length} order(s) past dispatch date`,
      totalRows: orders.length, generatedAt: now(),
    }
  },

  // ── 9. Orders on hold ─────────────────────────────────────────────────────
  ordersOnHold: (_p, db = getLocalDb()) => {
    const orders = (db.orders || []).filter((o: any) => o.status === 'hold')
    const rows = orders.map((o: any) => [
      o.orderNumber || '-', o.party || '-', o.article || '-', o.color || '-',
      String(o.qtyKg || '-'), o.supervisor || '-', o.holdReason || o.remarks || '-',
      fmtDate(o.timestamp || o.created_at || ''),
    ])
    return {
      title: 'Orders On Hold',
      columns: ['Order #', 'Party', 'Article', 'Color', 'Qty Kg', 'Supervisor', 'Hold Reason', 'Created'],
      rows, summary: `${orders.length} order(s) on hold`,
      totalRows: orders.length, generatedAt: now(),
    }
  },

  // ── 10. Machine-wise batch count ──────────────────────────────────────────
  machineWiseBatches: (_p, db = getLocalDb()) => {
    const machineMap: Record<string, { count: number; kg: number; orders: Set<string> }> = {}
    for (const order of (db.orders || [])) {
      if (closed(order)) continue
      for (const batch of (order.splits || [])) {
        if (batch.fmsDone) continue
        const machineName = batch.machine || order.machine || 'No machine yet'   // the batch's own machine
        if (!machineMap[machineName]) machineMap[machineName] = { count: 0, kg: 0, orders: new Set() }
        machineMap[machineName].count++
        machineMap[machineName].kg += parseFloat(batch.kg) || 0
        machineMap[machineName].orders.add(order.orderNumber)
      }
    }
    const rows = Object.entries(machineMap).sort((a, b) => b[1].count - a[1].count).map(([name, data]) => {
      const m = (db.machines || []).find((x: any) => x.name === name || x.id === name)
      const cap = m?.capacity || 0
      return [name, data.count, Math.round(data.kg) + ' kg', cap ? cap + ' kg' : '-', cap > 0 ? Math.round((data.kg / cap) * 100) + '%' : '-', data.orders.size]
    })
    return {
      title: 'Machine Wise Active Batch Count',
      columns: ['Machine', 'Active Batches', 'Loaded Kg', 'Capacity', 'Load %', 'Orders'],
      rows, summary: `${rows.length} machine(s) with active batches`,
      totalRows: rows.length, generatedAt: now(),
    }
  },

  // ── 11. Supervisor-wise orders ────────────────────────────────────────────
  supervisorWiseOrders: (_p, db = getLocalDb()) => {
    const supMap: Record<string, { inbox: number; active: number; overdue: number }> = {}
    for (const o of (db.orders || [])) {
      if (closed(o)) continue
      const sup = o.supervisor || 'No supervisor'
      if (!supMap[sup]) supMap[sup] = { inbox: 0, active: 0, overdue: 0 }
      if (['new', 'pending', 'assigned', 'hold'].includes(o.status)) supMap[sup].inbox++
      if (['splitting', 'in-process'].includes(o.status)) supMap[sup].active++
      const d = disp(o)
      if (d && daysUntil(d) < 0) supMap[sup].overdue++
    }
    const rows = Object.entries(supMap)
      .sort((a, b) => (b[1].active + b[1].inbox) - (a[1].active + a[1].inbox))
      .map(([name, data]) => [name, data.inbox, data.active, data.overdue, data.inbox + data.active])
    return {
      title: 'Supervisor Wise Pending Orders',
      columns: ['Supervisor', 'Waiting', 'Running', 'Overdue', 'Total Pending'],
      rows, summary: `${rows.length} supervisor(s) with pending work`,
      totalRows: rows.length, generatedAt: now(),
    }
  },

  // ── 12. Party-wise pending orders ─────────────────────────────────────────
  partyWiseOrders: (_p, db = getLocalDb()) => {
    const partyMap: Record<string, { count: number; kg: number; overdue: number }> = {}
    for (const o of (db.orders || [])) {
      if (closed(o)) continue
      const party = o.party || 'Unknown'
      if (!partyMap[party]) partyMap[party] = { count: 0, kg: 0, overdue: 0 }
      partyMap[party].count++
      partyMap[party].kg += parseFloat(o.qtyKg) || 0
      const d = disp(o)
      if (d && daysUntil(d) < 0) partyMap[party].overdue++
    }
    const rows = Object.entries(partyMap).sort((a, b) => b[1].count - a[1].count)
      .map(([party, data]) => [party, data.count, Math.round(data.kg) + ' kg', data.overdue])
    return {
      title: 'Party Wise Pending Orders',
      columns: ['Party', 'Pending Orders', 'Total Qty Kg', 'Overdue'],
      rows, summary: `${rows.length} parties with pending orders`,
      totalRows: rows.length, generatedAt: now(),
    }
  },

  // ── 13. All batches by process ────────────────────────────────────────────
  batchesByProcess: (_p, db = getLocalDb()) => {
    const procMap: Record<string, number> = {}
    for (const b of getAllBatches(db)) {
      if (b.fmsDone || closed(b._order)) continue
      const proc = b.fmsCurrentProcess || 'Not Started'
      procMap[proc] = (procMap[proc] || 0) + 1
    }
    const rows = Object.entries(procMap).sort((a, b) => b[1] - a[1])
      .map(([code, count]) => [code, getProcName(code, db.processList || []), count])
    return {
      title: 'Active Batches by Process',
      columns: ['Process Code', 'Process Name', 'Batch Count'],
      rows, summary: `${rows.length} processes with active batches`,
      totalRows: rows.length, generatedAt: now(),
    }
  },

  // ── 14. FOB reprocess pending ─────────────────────────────────────────────
  fobReprocessPending: (_p, db = getLocalDb()) => {
    const records = (db.fobRecords || []).filter((r: any) => r.fobReprocess)
      .sort((a: any, b: any) => daysSince(b.fobReprocessAt || b.createdAt) - daysSince(a.fobReprocessAt || a.createdAt))
    const rows = records.map((r: any) => [
      r.batchId || '-', r.subProdNo || '-', r.orderNo || '-', r.party || '-', r.article || '-',
      r.processName || r.processCode || '-', String(r.qtyKg || '-'),
      fmtDate(r.fobReprocessAt || r.createdAt),
      daysSince(r.fobReprocessAt || r.createdAt) + ' days', r.reason || '-',
    ])
    return {
      title: 'FOB Reprocess Pending',
      columns: ['Batch ID', 'Sub Prod No.', 'Order #', 'Party', 'Article', 'Process', 'Qty Kg', 'Marked On', 'Waiting', 'Reason'],
      rows, summary: `${records.length} FOB record(s) marked for reprocess`,
      totalRows: records.length, generatedAt: now(),
    }
  },

  // ── 15. Orders without planned dates ──────────────────────────────────────
  ordersNoPlanDate: (_p, db = getLocalDb()) => {
    const orders = (db.orders || []).filter((o: any) => {
      if (closed(o)) return false
      return !disp(o)
    })
    const rows = orders.map((o: any) => [
      o.orderNumber || '-', o.party || '-', o.article || '-', o.color || '-',
      String(o.qtyKg || '-'), o.status || '-', o.supervisor || '-',
      fmtDate(o.timestamp || o.created_at || ''),
    ])
    return {
      title: 'Orders With No Planned Dispatch Date',
      columns: ['Order #', 'Party', 'Article', 'Color', 'Qty Kg', 'Status', 'Supervisor', 'Created'],
      rows, summary: `${orders.length} order(s) with no planned date`,
      totalRows: orders.length, generatedAt: now(),
    }
  },

  // ── 16. All batches for a specific party ──────────────────────────────────
  batchesForParty: ({ partyName }, db = getLocalDb()) => {
    const q = (partyName || '').toLowerCase()
    const orders = (db.orders || []).filter((o: any) =>
      (o.party || '').toLowerCase().includes(q) || (o.orderNumber || '').toLowerCase().includes(q)
    )
    const rows: any[] = []
    for (const o of orders) {
      for (const b of (o.splits || [])) {
        rows.push([
          o.orderNumber, o.party, o.article, o.color, b.batchId || '-', b.subProdNo || '-',
          String(b.kg || '-'), b.fmsCurrentProcess || '-',
          b.fmsDone ? 'Done' : 'Active', fmtDate(disp(o)),
        ])
      }
    }
    return {
      title: `Batches for "${partyName}"`,
      columns: ['Order #', 'Party', 'Article', 'Color', 'Batch ID', 'Sub Prod No.', 'Kg', 'Current Process', 'Status', 'Dispatch Date'],
      rows, summary: `${rows.length} batch(es) across ${orders.length} order(s)`,
      totalRows: rows.length, generatedAt: now(),
    }
  },
}

// ── Query catalog string — AI uses this to pick the right function ─────────
export const QUERY_CATALOG = `
AVAILABLE QUERIES (use one of these function names + params):

1. batchesAtProcess({processCode, processName})
   → All active batches currently at a specific process
   → e.g. CBR: {processCode:"C", processName:"CBR"}

2. batchesStuckAtProcess({processCode, processName, days})
   → Batches at a process for more than N days

3. fobPendingApproval({minDays?})
   → FOB records not yet approved; optionally filter by minimum wait days

4. fobNotSent({})
   → FOB records raised but not yet sent to party

5. fobAllOpen({type?})
   → All open FOB records; type = "dyeing" | "rolling" | undefined for both

6. faultyOpenMoreThan({days})
   → Faulty batches open for more than N days

7. ordersDueInDays({days})
   → Orders with dispatch date within next N days

8. overdueOrders({groupBy?})
   → Orders past dispatch date; groupBy = "supervisor" | "machine" | "party" | undefined

9. ordersOnHold({})
   → All orders with status = hold

10. machineWiseBatches({})
    → Active batch count, Kg loaded, capacity % per machine

11. supervisorWiseOrders({})
    → Orders per supervisor: inbox, active, overdue counts

12. partyWiseOrders({})
    → Pending orders grouped by party name

13. batchesByProcess({})
    → Count of active batches at each FMS process stage

14. fobReprocessPending({})
    → FOB records marked for reprocess

15. ordersNoPlanDate({})
    → Active orders missing planned dispatch date

16. batchesForParty({partyName})
    → All batches for orders matching a party name or order number
`

// ── The lists as the AI Assistant page shows them (click to run, no AI needed) ──
export type ParamKind = 'process' | 'days' | 'party' | 'fobType' | 'groupBy'
export interface ReportDef { fn: string; group: 'Batches' | 'Orders' | 'FOB and Faulty'; label: string; hint: string; params?: { key: string; kind: ParamKind; label: string; def?: any; optional?: boolean }[] }
export const REPORT_LIST: ReportDef[] = [
  { fn: 'batchesByProcess', group: 'Batches', label: 'Batches at each process', hint: 'how many running batches each process has' },
  { fn: 'batchesAtProcess', group: 'Batches', label: 'Batches at a process', hint: 'every running batch at one process', params: [{ key: 'processCode', kind: 'process', label: 'Process' }] },
  { fn: 'batchesStuckAtProcess', group: 'Batches', label: 'Batches stuck at a process', hint: 'at one process for more than N days', params: [{ key: 'processCode', kind: 'process', label: 'Process' }, { key: 'days', kind: 'days', label: 'More than (days)', def: 2 }] },
  { fn: 'machineWiseBatches', group: 'Batches', label: 'Batches on each machine', hint: 'running batches and kg per machine' },
  { fn: 'batchesForParty', group: 'Batches', label: 'Batches of a party or order', hint: 'all batches for a party name or order number', params: [{ key: 'partyName', kind: 'party', label: 'Party or order no.' }] },
  { fn: 'ordersDueInDays', group: 'Orders', label: 'Orders due soon', hint: 'dispatch date within the next N days', params: [{ key: 'days', kind: 'days', label: 'Within (days)', def: 7 }] },
  { fn: 'overdueOrders', group: 'Orders', label: 'Overdue orders', hint: 'dispatch date has passed', params: [{ key: 'groupBy', kind: 'groupBy', label: 'Count by', optional: true }] },
  { fn: 'ordersNoPlanDate', group: 'Orders', label: 'Orders without a dispatch date', hint: 'not planned by the Date Calculator yet' },
  { fn: 'ordersOnHold', group: 'Orders', label: 'Orders on hold', hint: 'with the hold reason' },
  { fn: 'supervisorWiseOrders', group: 'Orders', label: 'Pending orders by supervisor', hint: 'waiting, running and overdue per supervisor' },
  { fn: 'partyWiseOrders', group: 'Orders', label: 'Pending orders by party', hint: 'orders, kg and overdue per party' },
  { fn: 'fobAllOpen', group: 'FOB and Faulty', label: 'Open FOB', hint: 'not approved yet', params: [{ key: 'type', kind: 'fobType', label: 'Type', optional: true }] },
  { fn: 'fobNotSent', group: 'FOB and Faulty', label: 'FOB not sent yet', hint: 'raised but the sample is not sent' },
  { fn: 'fobPendingApproval', group: 'FOB and Faulty', label: 'FOB waiting for approval', hint: 'optionally waiting at least N days', params: [{ key: 'minDays', kind: 'days', label: 'At least (days)', def: 0, optional: true }] },
  { fn: 'fobReprocessPending', group: 'FOB and Faulty', label: 'FOB in reprocess', hint: 'marked for reprocess' },
  { fn: 'faultyOpenMoreThan', group: 'FOB and Faulty', label: 'Faulty open for long', hint: 'waiting for a decision N days or more', params: [{ key: 'days', kind: 'days', label: 'At least (days)', def: 2 }] },
]
