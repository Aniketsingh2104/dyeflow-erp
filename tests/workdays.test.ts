// Machine sheet day planning: hours per batch, per-machine hours, cleaning days
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scheduleDates, hoursSettingsFrom, buildHolidaySet, cleaningDates, cleanCleaningDays, cleaningPlanFrom, latestCleaningDue } from '@/lib/workdays'

const hol = buildHolidaySet([], true)            // Sundays off
const D = (n: number) => ({ num: n, code: 'D' })
const run = (n: number, hs: any, clean: any = null, base = '2026-12-16') =>
  [...scheduleDates(Array.from({ length: n }, (_, i) => D(i + 1)), base, hol, hs, clean).values()]

test('8 h batches: 3 a day, Sunday skipped', () => {
  const hs = hoursSettingsFrom({}, [{ code: 'D', hours_per_batch: 8 }])
  assert.deepEqual(run(7, hs), ['2026-12-17', '2026-12-17', '2026-12-17', '2026-12-18', '2026-12-18', '2026-12-18', '2026-12-19'])
  assert.deepEqual(run(10, hs).slice(9), ['2026-12-21'])
})

test('machine hours win over Process Master: D 12 h → 2 a day', () => {
  const hs = hoursSettingsFrom({}, [{ code: 'D', hours_per_batch: 8 }], { D: 12 })
  assert.deepEqual(run(5, hs), ['2026-12-17', '2026-12-17', '2026-12-18', '2026-12-18', '2026-12-19'])
})

test('cleaning 4 h on 17/12: only 2 batches that day, the rest one slot later', () => {
  const hs = hoursSettingsFrom({}, [{ code: 'D', hours_per_batch: 8 }])
  const c = { days: [17], hours: 4 }
  assert.deepEqual(run(6, hs, c), ['2026-12-17', '2026-12-17', '2026-12-18', '2026-12-18', '2026-12-18', '2026-12-19'])
})

test('a cleaning day on a Sunday moves to Monday; 31 in a 30-day month → the 30th', () => {
  // 20/12/2026 is a Sunday
  assert.deepEqual([...cleaningDates({ days: [20], hours: 4 }, '2026-12-01', '2026-12-31', hol)], ['2026-12-21'])
  assert.deepEqual([...cleaningDates({ days: [31], hours: 4 }, '2026-11-01', '2026-11-30', hol)], ['2026-11-30'])
})

test('cleaning days list and hours default', () => {
  assert.deepEqual(cleanCleaningDays('17, 2 , 2, 40'), [2, 17])
  assert.equal(cleaningPlanFrom({ cleaning_days: [2, 17] }, { defaultCleaningHours: '5' })!.hours, 5)
  assert.equal(cleaningPlanFrom({ cleaning_days: [2], cleaning_hours: 6 }, { defaultCleaningHours: '5' })!.hours, 6)
  assert.equal(cleaningPlanFrom({ cleaning_days: [] }, {}), null)
})

test('banner: the latest cleaning day up to today', () => {
  const c = { days: [2, 17], hours: 4 }
  assert.equal(latestCleaningDue(c, '2026-12-17', hol), '2026-12-17')
  assert.equal(latestCleaningDue(c, '2026-12-16', hol), '2026-12-02')
  assert.equal(latestCleaningDue({ days: [13, 28], hours: 4 }, '2026-12-17', hol), '2026-12-14')   // 13/12 is a Sunday
})

import { buildShadeIndex, shadeOf, shadeRank } from '@/lib/shadeOf'
test('shade from Shade Master, then without codes, then parts, else a guess', () => {
  const idx = buildShadeIndex([{ shade_name: 'Silver', shade_group: 'Light' }, { shade_name: 'V ALMONDINE', shade_group: 'Light' },
    { shade_name: 'grey', shade_group: 'Medium' }, { shade_name: 'NAVY', shade_group: 'Dark' }, { shade_name: 'jet black', shade_group: 'extra dark' }])
  assert.deepEqual(shadeOf(' SILVER ', idx), { shade: 'Light', guess: false })
  assert.deepEqual(shadeOf('V ALMONDINE CKU-23348', idx), { shade: 'Light', guess: false })
  assert.deepEqual(shadeOf('QUITE SHADE/ GREY', idx), { shade: 'Medium', guess: false })
  assert.deepEqual(shadeOf('JET BLACK', idx), { shade: 'Extra Dark', guess: false })
  assert.deepEqual(shadeOf('DARK SHADOW', idx), { shade: 'Dark', guess: true })
  assert.deepEqual(shadeOf('APC', idx), { shade: 'Medium', guess: true })
  assert.equal(shadeRank('Extra Dark'), 4)
})

test('ready days: a not-ready number waits, ready ones move up into its place', () => {
  const hs = hoursSettingsFrom({}, [{ code: 'D', hours_per_batch: 8 }])
  // today 18/12 (Fri); #2 ready Tue 22/12 (after CBR, Heat-Set)
  const m = scheduleDates([{ num: 1, code: 'D', ready: '2026-12-18' }, { num: 2, code: 'D', ready: '2026-12-22' },
    { num: 3, code: 'D', ready: '2026-12-18' }, { num: 4, code: 'D', ready: '2026-12-18' }, { num: 5, code: 'D', ready: '2026-12-18' }],
    '2026-10-23', hol, hs, null, '2026-12-18')
  assert.deepEqual([1, 2, 3, 4, 5].map(n => m.get(n)), ['2026-12-18', '2026-12-22', '2026-12-18', '2026-12-18', '2026-12-19'])
})
