// FMS Overview: same rules as the FMS sheets (lib/fmsOverview.ts)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fmsOverview } from '@/lib/fmsOverview'

const procs = [{ code: 'C', name: 'CBR', display_order: 1 }, { code: 'H', name: 'Heat-Set', display_order: 2 }, { code: 'D', name: 'Dyeing', display_order: 3 }]
const today = '2026-12-22', now = new Date('2026-12-22T08:00:00Z').getTime()
const orders = [{ id: 'o1', status: 'in-process', process_route: ['C', 'H', 'D'] }, { id: 'o2', status: 'hold', process_route: ['C', 'H', 'D'] },
  { id: 'o3', status: 'cancelled', process_route: ['C', 'H'] }]
const b = (id: string, x: any) => ({ id, order_id: 'o1', status: 'in-process', kg: '100', batch_processes: [], created_at: '2026-12-01T00:00:00Z', ...x })
const batches = [
  b('b1', { current_process: 'H', sent_at: '2026-12-19T06:00:00Z', batch_processes: [{ process_code: 'C', status: 'done', done_at: '2026-12-22T05:00:00Z' }] }),
  b('b2', { current_process: 'H' }),                                       // no date → locked
  b('b3', { current_process: 'C', kg: '250' }),                            // coming next for H
  b('b4', { current_process: 'H', order_id: 'o2' }),                       // on hold
  b('b5', { current_process: 'H', is_faulty: true }),                      // faulty → not running
  b('b6', { status: 'pending', current_process: null, kg: '80' }),         // not started
  b('b7', { status: 'pending', current_process: null, order_id: 'o3' }),   // cancelled order → left out
  b('b8', { status: 'pending', current_process: null }),                   // unsplit repair → left out
]
const plans = [{ batch_id: 'b1', d_h: '2026-12-20' }, { batch_id: 'b3', d_c: '2026-12-22' }, { batch_id: 'b6', d_c: '2026-12-21' }]

test('rows follow the FMS sheet rules', () => {
  const { rows, first } = fmsOverview({ procs, batches, orders, plans, faulty: [{ process_code: 'H', status: 'open' }, { process_code: 'H', status: 'ok' }],
    fob: [{ batch_id: 'b1', process_code: 'D', status: 'sent' }], repairPending: ['b8'], today, now })
  const [c, h, d] = rows
  assert.deepEqual([h.running, h.kg, h.late, h.noDate, h.hold, h.coming, h.faulty], [2, 200, 1, 1, 1, 1, 1])
  assert.equal(h.oldestDays, 21)                                          // b2: no enter time → created 01/12
  assert.deepEqual([c.running, c.kg, c.dueToday, c.doneToday, c.done7], [1, 250, 1, 1, 1])
  assert.deepEqual([d.running, d.coming, d.fob], [0, 2, 1])               // b1 + b2 at H come next to D (b4 held, b5 faulty)
  assert.deepEqual(first, { waiting: 1, kg: 80, late: 1, dueToday: 0, noDate: 0, oldestDays: 21 })
})
