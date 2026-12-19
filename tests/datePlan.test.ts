// Date Calculator plan + machine ready dates (lib/datePlan.ts)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planBatch, readyDate, planReasons, processDaysFrom, stepDone } from '@/lib/datePlan'
import { buildHolidaySet } from '@/lib/workdays'

const hol = buildHolidaySet([], true)   // Sundays off
const T = '2026-12-18'                  // Fri
const maps = processDaysFrom([])        // every step 1 day
const rules = { repairMachineDays: 5, repairNoMachineDays: 3 }
const R = (s: string) => s.split('/')

test('ready date: earlier steps not done + Process Days', () => {
  const b = { process_route: R('C/H/D/F/Packing/Dispatch'), status: 'pending', batch_processes: [] }
  assert.deepEqual(readyDate(b, {}, 'D', maps.dayMap, hol, T), { date: '2026-12-22', after: ['C', 'H'] })
  const atD = { ...b, status: 'in-process', current_process: 'D' }
  assert.equal(readyDate(atD, {}, 'D', maps.dayMap, hol, T).date, T)
  const two = processDaysFrom([{ code: 'H', days: 2 }])
  assert.equal(readyDate(b, {}, 'D', two.dayMap, hol, T).date, '2026-12-23')
})

test('numbered: machine date kept, back (not before today) and forward', () => {
  const r = planBatch({ route: R('C/H/D/F/Packing/Dispatch'), machineSteps: [{ code: 'D', machine: 'j28', num: 1, date: '2026-12-22' }],
    orderDate: T, repairStart: '', hold: false, locks: {} }, 371, maps, hol, T, rules)
  assert.equal(r.status, 'planned')
  assert.deepEqual(r.dates, { C: '2026-12-19', H: '2026-12-21', D: '2026-12-22', F: '2026-12-23', Packing: '2026-12-24', Dispatch: '2026-12-25', FinalDispatch: '2026-12-26' })
  assert.deepEqual(r.src, { route: 'C/H/D/F/Packing/Dispatch', m: { D: 'j28|2026-12-22' } })
})

test('two machine steps both keep their dates; a lock is kept', () => {
  const r = planBatch({ route: R('C/S/H/D/F/Packing/Dispatch'),
    machineSteps: [{ code: 'S', machine: 'j30', num: 5, date: '2026-12-21' }, { code: 'D', machine: 'j28', num: 25, date: '2026-12-28' }],
    orderDate: T, repairStart: '', hold: false, locks: { Dispatch: '2027-01-04' } }, 298, maps, hol, T, rules)
  assert.equal(r.dates.S, '2026-12-21'); assert.equal(r.dates.H, '2026-12-22'); assert.equal(r.dates.D, '2026-12-28')
  assert.equal(r.dates.C, '2026-12-19'); assert.equal(r.dates.Dispatch, '2027-01-04')
})

test('machine without a number → waiting; on hold → nothing; no machine → from the order date', () => {
  assert.equal(planBatch({ route: R('H/D/F/Packing/Dispatch'), machineSteps: [{ code: 'D', machine: 'j35', num: null, date: null }],
    orderDate: T, repairStart: '', hold: false, locks: {} }, 17, maps, hol, T, rules).status, 'waiting')
  assert.equal(planBatch({ route: R('D/F/Packing/Dispatch'), machineSteps: [], orderDate: T, repairStart: '', hold: true, locks: {} }, 1, maps, hol, T, rules).status, 'hold')
  const r = planBatch({ route: R('R/Packing/Dispatch'), machineSteps: [], orderDate: T, repairStart: '', hold: false, locks: {} }, 374, maps, hol, T, rules)
  assert.deepEqual(r.dates, { R: '2026-12-19', Packing: '2026-12-21', Dispatch: '2026-12-22', FinalDispatch: '2026-12-23' })
})

test('capacity: a full day moves the batch to the next working day', () => {
  const caps = processDaysFrom([{ code: 'F', days: 1, capacity: 500 }])
  const load = { F: { '2026-12-23': 400 } }
  const r = planBatch({ route: R('D/F/Packing/Dispatch'), machineSteps: [{ code: 'D', machine: 'j', num: 1, date: '2026-12-22' }],
    orderDate: T, repairStart: '', hold: false, locks: {} }, 346, caps, hol, T, rules, load)
  assert.equal(r.dates.F, '2026-12-24')
})

test('needs update: date moved, machine changed, number removed, route changed', () => {
  const src = { route: 'C/D/F', m: { D: 'j28|2026-12-26' } }
  const nm = (c: string) => c === 'D' ? 'Dyeing' : c, mn = (id: string) => id === 'j28' ? 'Jet 28' : id === 'j31' ? 'Jet 31' : id
  assert.deepEqual(planReasons(src, R('C/D/F'), [{ code: 'D', machine: 'j28', num: 17, date: '2026-12-28' }], nm, mn), ['Dyeing date moved 26/12 → 28/12 (Jet 28 #17)'])
  assert.deepEqual(planReasons(src, R('C/D/F'), [{ code: 'D', machine: 'j31', num: 2, date: '2026-12-26' }], nm, mn), ['Dyeing machine changed: Jet 28 → Jet 31'])
  assert.deepEqual(planReasons(src, R('C/D/F'), [{ code: 'D', machine: 'j28', num: null, date: null }], nm, mn), ['Dyeing number removed on Jet 28'])
  assert.deepEqual(planReasons(src, R('C/H/D/F'), [], nm, mn), ['Route changed'])
  assert.deepEqual(planReasons(src, R('C/D/F'), [{ code: 'D', machine: 'j28', num: 17, date: '2026-12-26' }], nm, mn), [])
})

test('steps already done keep their day; the next ones are not before today', () => {
  const inp = { route: R('C/D/F/Packing/Dispatch'), machineSteps: [{ code: 'D', machine: 'j30', num: 1, date: '2026-12-15' }],
    orderDate: '2026-12-10', repairStart: '', hold: false, locks: {}, done: { C: '2026-12-14', D: '2026-12-15' } }
  const p = planBatch(inp, 100, maps, hol, T, rules)
  assert.equal(p.dates.C, '2026-12-14')
  assert.equal(p.dates.D, '2026-12-15')
  assert.equal(p.dates.F, T)                   // running now
  assert.equal(p.dates.Packing, '2026-12-19')
  assert.equal(p.dates.Dispatch, '2026-12-21') // Sunday skipped
})

test('a typed date on a machine step is ignored — the machine sheet date wins', () => {
  const inp = { route: R('D/F/Packing/Dispatch'), machineSteps: [{ code: 'D', machine: 'j28', num: 4, date: '2026-12-23' }],
    orderDate: '2026-12-10', repairStart: '', hold: false, locks: { D: '2026-12-22', F: '2026-12-26' } }
  const p = planBatch(inp, 100, maps, hol, T, rules)
  assert.equal(p.dates.D, '2026-12-23')
  assert.equal(p.dates.F, '2026-12-26')
})

test('a step marked Faulty is over for the machine plan', () => {
  const b = { process_route: R('C/D/F'), status: 'faulty', current_process: null, batch_processes: [{ process_code: 'D', status: 'faulty' }] }
  assert.equal(stepDone(b, R('C/D/F'), 'D'), true)
  assert.equal(stepDone(b, R('C/D/F'), 'F'), false)
})
