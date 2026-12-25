// AI Assistant lists: the snapshot (lib/snapshotBuild.ts) and the lists run on it (lib/reportQueries.ts)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSnapshot } from '@/lib/snapshotBuild'
import { QUERY_LIBRARY, REPORT_LIST } from '@/lib/reportQueries'
import { todayIST, addDaysYMD } from '@/lib/istDate'

const today = todayIST(), d = (n: number) => addDaysYMD(today, n)
const iso = (n: number) => new Date(Date.now() - n * 86400000).toISOString()
const o = (id: string, x: any) => ({ id, order_number: 'ORD-' + id, party: 'CKU', article: 'A1', color: 'RED', qty_kg: '100', status: 'in-process',
  supervisor_id: 's1', supervisors: { name: 'Kundan' }, machine_id: null, process_route: ['C', 'D'], planned_dates: {}, created_at: iso(10), ...x })
const b = (id: string, order: string, x: any) => ({ id, batch_id: `ORD-${order}-B1`, order_id: order, kg: '100', status: 'in-process', current_process: 'D',
  fms_enter_at: { D: iso(5) }, machine_id: 'm1', machines: { name: 'Jet 1' }, ...x })
const db = () => buildSnapshot({
  orders: [
    o('1', { planned_dates: { FinalDispatch: d(-3), Dispatch: d(5) } }),                    // overdue by Final Dispatch
    o('2', { planned_dates: { Dispatch: d(4) }, supervisor_id: null, supervisors: null, status: 'new' }),   // due in 4 days, no supervisor
    o('3', { status: 'cancelled', planned_dates: { FinalDispatch: d(-9) } }),               // cancelled: never pending
    o('4', { status: 'done', planned_dates: { FinalDispatch: d(-9) } }),
    o('5', { status: 'hold', hold_reason: 'Payment', party: 'VAU' }),
  ],
  batches: [b('b1', '1', {}), b('b2', '2', { current_process: null, fms_enter_at: {}, machine_id: null, machines: null }),
    b('b3', '3', {}), b('b4', '4', { status: 'done' }), b('b5', '5', { machine_id: 'm2', machines: null, current_process: 'C', fms_enter_at: { C: iso(1) } })],
  machines: [{ id: 'm1', name: 'Jet 1', capacity: 500 }, { id: 'm2', name: 'Jet 2', capacity: 300 }],
  supervisors: [{ id: 's1', name: 'Kundan' }], procs: [{ code: 'C', name: 'CBR', is_enabled: true, display_order: 1 }, { code: 'D', name: 'Dyeing', is_enabled: true, display_order: 2 }],
  fob: [{ id: 'f1', batch_id: 'b1', status: 'open', fob_type: 'dyeing', fob_kg: 10, process_code: 'D', created_at: iso(3) },
    { id: 'f2', batch_id: 'b1', status: 'approved', fob_type: 'dyeing', fob_kg: 5, process_code: 'D', created_at: iso(8) }],
  faulty: [{ id: 'x1', batch_id: 'b1', status: 'open', faulty_type: 'Shade', faulty_kg: 20, process_code: 'D', created_at: iso(4) }],
  plans: [],
})
const run = (fn: string, p: any = {}) => QUERY_LIBRARY[fn](p, db())

test('snapshot: dispatch date is Final Dispatch, then Dispatch; a batch carries its own machine', () => {
  const s = db()
  assert.equal(s.orders[0].dispatchDate, d(-3)); assert.equal(s.orders[1].dispatchDate, d(4)); assert.equal(s.orders[4].dispatchDate, '')
  assert.equal(s.orders[0].splits[0].machine, 'Jet 1'); assert.equal(s.orders[4].splits[0].machine, 'Jet 2')   // by id when the name is not joined
})
test('cancelled and done orders are not pending anywhere', () => {
  assert.deepEqual(run('overdueOrders').rows.map(r => r[0]), ['ORD-1'])
  assert.deepEqual(run('batchesAtProcess', { processCode: 'D', processName: 'Dyeing' }).rows.map(r => r[0]), ['ORD-1-B1'])
  assert.deepEqual(run('batchesByProcess').rows.map(r => [r[0], r[2]]).sort(), [['C', 1], ['D', 1], ['Not Started', 1]])
  assert.deepEqual(run('partyWiseOrders').rows.map(r => [r[0], r[1], r[3]]), [['CKU', 2, 1], ['VAU', 1, 0]])
  assert.deepEqual(run('ordersNoPlanDate').rows.map(r => r[0]), ['ORD-5'])
})
test('orders due soon: by dispatch date, held orders left out', () => {
  assert.deepEqual(run('ordersDueInDays', { days: 7 }).rows.map(r => [r[0], r[9]]), [['ORD-2', '4 days']])
  assert.equal(run('ordersDueInDays', { days: 2 }).totalRows, 0)
})
test('by supervisor: new and held orders wait; orders without a supervisor are named', () => {
  const rows = Object.fromEntries(run('supervisorWiseOrders').rows.map(r => [r[0], r.slice(1)]))
  assert.deepEqual(rows['Kundan'], [1, 1, 1, 2])            // waiting (hold), running, overdue, total
  assert.deepEqual(rows['No supervisor'], [1, 0, 0, 1])
})
test('machines: counted by the batch\'s machine', () => {
  assert.deepEqual(run('machineWiseBatches').rows.map(r => [r[0], r[1]]).sort(), [['Jet 1', 1], ['Jet 2', 1], ['No machine yet', 1]])
})
test('stuck at a process: more than N days since the batch reached it', () => {
  assert.deepEqual(run('batchesStuckAtProcess', { processCode: 'D', processName: 'Dyeing', days: 3 }).rows.map(r => [r[0], r[9]]), [['ORD-1-B1', '5 days']])
  assert.equal(run('batchesStuckAtProcess', { processCode: 'D', days: 5 }).totalRows, 0)
})
test('FOB and faulty lists', () => {
  assert.equal(run('fobAllOpen').totalRows, 1); assert.equal(run('fobNotSent').totalRows, 1); assert.equal(run('fobReprocessPending').totalRows, 0)
  assert.equal(run('faultyOpenMoreThan', { days: 2 }).totalRows, 1); assert.equal(run('faultyOpenMoreThan', { days: 9 }).totalRows, 0)
})
test('every list on the page exists and runs on an empty factory', () => {
  const empty = buildSnapshot({ orders: [], batches: [], machines: [], supervisors: [], fob: [], faulty: [], procs: [], plans: [] })
  for (const def of REPORT_LIST) {
    assert.ok(QUERY_LIBRARY[def.fn], def.fn)
    const p = Object.fromEntries((def.params || []).map(q => [q.key, q.def ?? (q.kind === 'days' ? 1 : '')]))
    assert.equal(QUERY_LIBRARY[def.fn](p, empty).totalRows, 0, def.fn)
  }
  assert.equal(REPORT_LIST.length, Object.keys(QUERY_LIBRARY).length)
})
