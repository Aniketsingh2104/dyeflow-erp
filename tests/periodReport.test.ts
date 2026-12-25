// Reports page: what happened in a period (lib/periodReport.ts)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { periodReport, periodOf, whatsappText } from '@/lib/periodReport'
import { ymdIST } from '@/lib/istDate'

const procs = [{ code: 'C', name: 'CBR', display_order: 1 }, { code: 'D', name: 'Dyeing', display_order: 2 }, { code: 'Dispatch', name: 'Dispatch', display_order: 9 }]
const supervisors = [{ id: 's1', name: 'Kundan' }, { id: 's2', name: 'Arpit' }]
const orders = [
  { id: 'o1', party: 'CKU', qty_kg: '100.5', status: 'in-process', supervisor_id: 's1', created_at: '2026-12-10T05:00:00Z' },
  { id: 'o2', party: 'CKU', qty_kg: '200', status: 'new', supervisor_id: null, created_at: '2026-12-10T20:00:00Z' },      // 01:30 on 11/12 in India
  { id: 'o3', party: 'VAU', qty_kg: '50', status: 'cancelled', supervisor_id: 's2', created_at: '2026-12-12T05:00:00Z' },  // cancelled: not received
  { id: 'o4', party: 'VAU', qty_kg: '70', status: 'done', supervisor_id: 's2', created_at: '2026-11-20T05:00:00Z' },       // before the period
]
const steps = [
  { process_code: 'C', status: 'done', done_at: '2026-12-11T06:00:00Z', order_id: 'o1', kg: '100' },
  { process_code: 'D', status: 'done', done_at: '2026-12-12T06:00:00Z', order_id: 'o1', kg: '100' },
  { process_code: 'Dispatch', status: 'done', done_at: '2026-12-12T07:00:00Z', order_id: 'o4', kg: '70' },
  { process_code: 'D', status: 'fob', done_at: '2026-12-12T06:00:00Z', order_id: 'o1', kg: '100' },     // not a done step
  { process_code: 'C', status: 'done', done_at: '2026-11-30T06:00:00Z', order_id: 'o4', kg: '70' },     // before the period
  { process_code: 'C', status: 'done', done_at: null, order_id: 'o1', kg: '100' },                      // no time: not counted
]
const faulty = [{ order_id: 'o1', process_code: 'D', faulty_type: 'Shade', faulty_kg: '20', status: 'open', created_at: '2026-12-12T08:00:00Z' },
  { order_id: 'o1', process_code: 'D', faulty_type: 'Shade', faulty_kg: '5', status: 'resolved', created_at: '2026-12-13T08:00:00Z' }]
const fob = [{ order_id: 'o1', process_code: 'D', fob_type: 'dyeing', fob_kind: 'sample', fob_kg: '10', status: 'repairing', created_at: '2026-12-12T09:00:00Z' }]
const run = (from: string, to: string) => periodReport({ from, to, ymd: ymdIST, orders, steps, faulty, fob, procs, supervisors })

test('totals count only what happened inside the India dates', () => {
  const r = run('2026-12-01', '2026-12-31')
  assert.deepEqual(r.totals, { orders: 2, ordersKg: 300.5, steps: 3, stepsKg: 270, dispatched: 1, dispatchedKg: 70, faulty: 2, faultyKg: 25, fob: 1, fobKg: 10 })
})
test('an order made late in the evening UTC belongs to the next India day', () => {
  const r = run('2026-12-01', '2026-12-31')
  assert.deepEqual(r.byDay.map(d => [d.day, d.orders]), [['2026-12-13', 0], ['2026-12-12', 0], ['2026-12-11', 1], ['2026-12-10', 1]])
  assert.equal(run('2026-12-11', '2026-12-11').totals.orders, 1)
  assert.equal(run('2026-12-11', '2026-12-11').totals.steps, 1)
})
test('by process: in Process Master order, with faulty + FOB against the kg processed', () => {
  const r = run('2026-12-01', '2026-12-31')
  assert.deepEqual(r.byProcess.map(p => [p.code, p.steps, p.stepsKg, p.faulty, p.fob, p.issuePct]),
    [['C', 1, 100, 0, 0, 0], ['D', 1, 100, 2, 1, 35], ['Dispatch', 1, 70, 0, 0, 0]])
  // faulty raised where nothing was processed in the period → no percentage
  assert.equal(run('2026-12-13', '2026-12-13').byProcess[0].issuePct, null)
})
test('by supervisor: period numbers + today\'s open orders; orders without a supervisor come last', () => {
  const r = run('2026-12-01', '2026-12-31')
  assert.deepEqual(r.bySupervisor.map(s => [s.name, s.orders, s.steps, s.dispatched, s.waitingNow, s.runningNow]),
    [['Kundan', 1, 2, 0, 0, 1], ['Arpit', 0, 1, 1, 0, 0], ['No supervisor', 1, 0, 0, 1, 0]])
})
test('by party: open kg is today\'s (done and cancelled orders are not open)', () => {
  const r = run('2026-12-01', '2026-12-31')
  assert.deepEqual(r.byParty.map(p => [p.party, p.orders, p.ordersKg, p.dispatchedKg, p.openKgNow]), [['CKU', 2, 300.5, 0, 300.5], ['VAU', 0, 0, 70, 0]])
})
test('faulty and FOB lines: by process and type, with where they stand now', () => {
  const r = run('2026-12-01', '2026-12-31')
  assert.deepEqual(r.issues.map(i => [i.kind, i.process, i.type, i.n, i.kg, i.open, i.repairing, i.closed]),
    [['Faulty', 'Dyeing', 'Shade', 2, 25, 1, 0, 1], ['FOB', 'Dyeing', 'dyeing · sample', 1, 10, 0, 1, 0]])
})
test('an empty period gives zeros, and supervisors still show their open orders', () => {
  const r = run('2026-10-01', '2026-10-31')
  assert.equal(r.totals.orders + r.totals.steps + r.totals.faulty + r.totals.fob, 0)
  assert.equal(r.byDay.length, 0); assert.equal(r.bySupervisor.length, 2)
})
test('ready-made periods', () => {
  assert.deepEqual(periodOf('today', '2026-12-25'), { from: '2026-12-25', to: '2026-12-25' })
  assert.deepEqual(periodOf('yesterday', '2027-01-01'), { from: '2026-12-31', to: '2026-12-31' })
  assert.deepEqual(periodOf('week', '2026-12-25'), { from: '2026-12-21', to: '2026-12-25' })      // Friday → Monday of that week
  assert.deepEqual(periodOf('week', '2026-12-27'), { from: '2026-12-21', to: '2026-12-27' })      // Sunday is the week's last day
  assert.deepEqual(periodOf('month', '2026-12-25'), { from: '2026-12-01', to: '2026-12-25' })
  assert.deepEqual(periodOf('lastmonth', '2027-01-10'), { from: '2026-12-01', to: '2026-12-31' })
  assert.deepEqual(periodOf('lastmonth', '2026-03-05'), { from: '2026-02-01', to: '2026-02-28' })
})
test('WhatsApp summary: the page\'s numbers, one day named with its weekday, empty parts left out', () => {
  const t = whatsappText(run('2026-12-12', '2026-12-12'))
  assert.ok(t.includes('📅 12/12/2026 (Saturday)'))
  assert.ok(t.includes('• Steps done: *2* (170 kg)')); assert.ok(t.includes('• Dispatched: *1* (70 kg)'))
  assert.ok(t.includes('• Dyeing: 1 step, 100 kg')); assert.ok(t.includes('• Kundan: 1 step done, 100 kg'))
  assert.ok(t.includes('• Faulty at Dyeing — Shade: 1 (20 kg)')); assert.ok(t.includes('• FOB at Dyeing — dyeing · sample: 1 (10 kg)'))
  const m = whatsappText(run('2026-12-01', '2026-12-31'))
  assert.ok(m.includes('📅 01/12/2026 to 31/12/2026')); assert.ok(m.includes('• No supervisor: 1 order received'))
  const e = whatsappText(run('2026-10-01', '2026-10-31'))
  assert.ok(!e.includes('BY PROCESS') && !e.includes('BY SUPERVISOR') && !e.includes('FAULTY AND FOB'))
})
