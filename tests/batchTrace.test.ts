// Batch Trace: steps of one batch (lib/batchTrace.ts)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { traceSteps, traceHistory } from '@/lib/batchTrace'

test('steps: status, planned, late, machine and number', () => {
  const batch = { status: 'in-process', current_process: 'F', process_route: ['D', 'F', 'Packing'], process_machine_map: { D: 'm1' },
    date_calc_plan: { byProcess: { D: 4 } }, sent_at: '2026-12-19T05:00:00Z', fms_enter_at: { F: '2026-12-19T09:00:00Z' },
    batch_processes: [{ process_code: 'D', status: 'done', done_at: '2026-12-19T08:46:00Z' }] }
  const s = traceSteps(batch, {}, { d_d: '2026-12-19', d_f: '2026-12-20' }, { D: 'Dyeing', F: 'Finish' }, { m1: 'Athena 1' }, '2026-12-22')
  assert.deepEqual(s.map(x => x.status), ['done', 'here', 'pending'])
  assert.deepEqual([s[0].late, s[0].machine, s[0].no, s[0].enter], [false, { id: 'm1', name: 'Athena 1' }, 4, '2026-12-19T05:00:00Z'])
  assert.deepEqual([s[1].late, s[1].lateDays, s[1].name], [true, 2, 'Finish'])
  assert.deepEqual([s[2].planned, s[2].late, s[2].machine], ['', null, null])            // no date → nothing to judge
})

test('history: readable labels, process names', () => {
  const h = traceHistory([{ created_at: '2', action: 'process_done', old_value: 'D', new_value: 'F', username: 'a' }, { created_at: '1', action: 'some_new_thing', note: 'x' }], { D: 'Dyeing', F: 'Finish' })
  assert.deepEqual(h.map(x => [x.label, x.text]), [['Some new thing', 'x'], ['Step done', 'Dyeing → Finish']])
})
