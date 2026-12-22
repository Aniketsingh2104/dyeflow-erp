// Machine Board: queue per machine (lib/machineBoard.ts)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { machineBoard } from '@/lib/machineBoard'

const machines = [{ id: 'm1', name: 'Jet 1', capacity: 250, section: 'LongJet' }, { id: 'm2', name: 'Jet 2', capacity: 100, section: 'UJET' }, { id: 'm3', name: 'Old', capacity: 50, is_active: false }]
const orders = [{ id: 'o1', status: 'in-process', color: 'NAVY', process_route: ['C', 'S', 'D', 'F'] }, { id: 'o2', status: 'cancelled', process_route: ['D'] }]
const b = (id: string, x: any) => ({ id, batch_id: id, order_id: 'o1', status: 'pending', kg: '100', batch_processes: [], ...x })

test('queue, numbers, running, late, next, done', () => {
  const rows = machineBoard({ machines, orders, today: '2026-12-22', repairPending: ['b6'], batches: [
    b('b1', { process_machine_map: { S: 'm2', D: 'm1' }, date_calc_plan: { byProcess: { D: 2 }, byProcessDates: { D: '2026-12-20' } } }),
    b('b2', { status: 'in-process', current_process: 'D', process_machine_map: { S: 'm2', D: 'm1' }, date_calc_plan: { byProcess: { D: 1 }, byProcessDates: { D: '2026-12-22' } },
      batch_processes: [{ process_code: 'S', status: 'done', done_at: '2026-12-22T05:00:00Z' }] }),
    b('b3', { machine_id: 'm1', kg: '50' }),                                   // no map → its own machine for S and D
    b('b4', { status: 'done', process_machine_map: { D: 'm1' }, batch_processes: [{ process_code: 'D', status: 'done', done_at: '2026-12-18T05:00:00Z' }] }),
    b('b5', { order_id: 'o2', machine_id: 'm1' }),                             // cancelled order
    b('b6', { machine_id: 'm1' }),                                             // unsplit repair
    b('b7', { status: 'faulty', machine_id: 'm1' }),                           // waiting on Faulty
  ] })
  assert.equal(rows.length, 2)
  const [m1, m2] = rows
  assert.deepEqual([m1.n, m1.kg, m1.numbered, m1.running, m1.late, m1.doneToday, m1.done7], [4, 300, 2, 1, 1, 0, 1])   // b1 D, b2 D, b3 S + D
  assert.deepEqual(m1.next, { no: 1, batch: 'b2', color: 'NAVY', kg: 100, dt: '2026-12-22' })
  assert.deepEqual([m2.n, m2.kg, m2.numbered, m2.doneToday], [1, 100, 0, 1])                                           // b1 S (b2's S is done)
})
