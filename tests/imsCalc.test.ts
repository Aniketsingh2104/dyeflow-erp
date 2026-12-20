// Colour Store IMS: actual avg from uploads, non-moving, run-out date, order today, month in / out
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { imsCalc, monthInOut, addWorkDays, workDays, avgOff, fillGaps, excessBuys, Pt } from '@/lib/imsCalc'

// uploads Mon–Sat 1/12 … 19/12/2026 (Sundays 6/12, 13/12 skipped) — 17 days
const days: string[] = []
for (let d = 1; d <= 19; d++) { const s = `2026-12-${String(d).padStart(2, '0')}`; if (![6, 13].includes(d)) days.push(s) }
const series = (f: (i: number) => number): Pt[] => days.map((date, i) => ({ date, kg: f(i) }))

test('working days skip Sundays', () => {
  assert.equal(workDays('2026-12-01', '2026-12-19'), 16)
  assert.equal(addWorkDays('2026-12-19', 1), '2026-12-21')          // Sat → Mon
  assert.equal(addWorkDays('2026-12-19', 10), '2026-12-31')
})

test('actual avg = total fall ÷ working days; rises (inward) do not count', () => {
  // 500 kg, uses 20 a day, a 300 kg delivery on 10/12
  const p = series(i => 500 - 20 * i + (days[i] >= '2026-12-10' ? 300 : 0))
  const c = imsCalc(p, '2026-12-19', 10, 400, 5)
  assert.equal(c.actualDays, 17)
  assert.equal(c.actualAvg, 18.75)             // 15 falls × 20 (one day was a delivery) ÷ 16 working days
  assert.equal(c.stockKg, 480)
  assert.equal(c.daysLeft, 25.6); assert.equal(c.orderToday, false)
  assert.equal(c.status, 'excess')
  assert.ok(avgOff(10, 20) === false && avgOff(8, 20) === true && avgOff(50, 20) === true)
})

test('too few uploads → no actual; the typed avg is used for the run-out date', () => {
  const p = series(i => 100 - i).slice(-5)
  const c = imsCalc(p, '2026-12-19', 25, 300, 5)
  assert.equal(c.actualAvg, null); assert.equal(c.useAvg, 25)
  assert.equal(c.daysLeft, 3.4); assert.equal(c.runsOut, '2026-12-23'); assert.equal(c.orderToday, true)
  assert.equal(c.status, 'crit')
})

test('zero, not in report, healthy / 33–66 bands', () => {
  assert.equal(imsCalc(series(i => Math.max(0, 40 - 5 * i)), '2026-12-19', 5, 40, 4).status, 'zero')
  assert.equal(imsCalc(series(i => Math.max(0, 40 - 5 * i)), '2026-12-19', 5, 40, 4).orderToday, true)          // empty and in use
  assert.equal(imsCalc(series(() => 0), '2026-12-19', 5, 40, 4).orderToday, false)                              // empty, not used in the uploads
  assert.equal(imsCalc(series(() => 10).slice(0, -1), '2026-12-19', 5, 40, 4).status, 'notinreport')
  assert.equal(imsCalc(series(() => 30), '2026-12-19', 5, 40, 4).status, 'ok')
  assert.equal(imsCalc(series(() => 20), '2026-12-19', 5, 40, 4).status, 'warn')
})

test('non-moving only once the uploads cover the N days', () => {
  const flat = series(() => 11)
  assert.equal(imsCalc(flat, '2026-12-19', 8.75, 52.5, 4).nonMoving, false)          // only 18 days of uploads
  const long: Pt[] = [{ date: '2026-11-01', kg: 15 }, { date: '2026-11-10', kg: 11 }, ...flat]
  const c = imsCalc(long, '2026-12-19', 8.75, 52.5, 4)
  assert.equal(c.lastFall, '2026-11-10'); assert.equal(c.nonMoving, true); assert.equal(c.status, 'nonmoving'); assert.equal(c.runsOut, null)
})

test('month in / out from day-to-day changes', () => {
  const p: Pt[] = [{ date: '2026-11-30', kg: 100 }, { date: '2026-12-01', kg: 80 }, { date: '2026-12-02', kg: 300 }, { date: '2026-12-03', kg: 250 }]
  assert.deepEqual(monthInOut(p, '2026-12'), { opening: 100, inward: 220, outward: 70, balance: 250, uploads: 3, openingFromPrev: true })
  assert.equal(monthInOut(p, '2026-10'), null)
})

test('a day missing from the report after the first upload counts as 0 kg', () => {
  const p: Pt[] = [{ date: '2026-12-02', kg: 12 }, { date: '2026-12-04', kg: 7 }]
  const all = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']
  const f = fillGaps(p, all)
  assert.deepEqual(f.pts, [{ date: '2026-12-02', kg: 12 }, { date: '2026-12-03', kg: 0 }, { date: '2026-12-04', kg: 7 }, { date: '2026-12-05', kg: 0 }])
  assert.deepEqual([...f.filled], ['2026-12-03', '2026-12-05'])
  assert.equal(imsCalc(f.pts, '2026-12-05', 2, 20, 4).status, 'zero')            // left the report → empty
  assert.equal(imsCalc(f.pts, '2026-12-05', 2, 20, 4).orderToday, true)
  assert.equal(fillGaps([], all).pts.length, 0)                                    // never uploaded stays "not in report"
  assert.equal(imsCalc([], '2026-12-05', 2, 20, 4).status, 'notinreport')
})

test('bought in excess: previous upload above MAX and this upload higher', () => {
  // Levocol LM7, MAX 150: 17/12 158.2 → 18/12 408.3 = +250.1 bought in excess
  const p: Pt[] = [{ date: '2026-12-15', kg: 120 }, { date: '2026-12-16', kg: 160 }, { date: '2026-12-17', kg: 158.2 },
    { date: '2026-12-18', kg: 408.3 }, { date: '2026-12-19', kg: 408.3 }]
  assert.deepEqual(excessBuys(p, 150), [{ date: '2026-12-18', prevDate: '2026-12-17', prev: 158.2, kg: 408.3, inc: 250.1 }])
  // 15/12 → 16/12 rose ABOVE MAX but was below before: not counted · same stock: not counted
  assert.equal(excessBuys(p, 170).length, 0)                  // 17/12 (158.2) not above MAX 170
  assert.equal(excessBuys(p, null).length, 0)                 // no MAX, nothing to check
  // a day missing from the report is 0 (fillGaps): no purchase "in excess" when it comes back
  const g = fillGaps([{ date: '2026-12-01', kg: 200 }, { date: '2026-12-03', kg: 300 }], ['2026-12-01', '2026-12-02', '2026-12-03'])
  assert.equal(excessBuys(g.pts, 150).length, 0)
})
