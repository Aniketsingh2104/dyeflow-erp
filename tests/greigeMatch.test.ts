// Greige: lot numbers, financial years, which lot an order used, what is left on a lot
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lotKey, parseLot, finYearOf, matchOrder, matchAll, indexLots, lotBalance, orderShare, addHoursSkipping } from '@/lib/greigeMatch'

const L = (id: string, lot: string, fy: string, party: string, rec: string, kg = 100, taka = 4, status = 'active') =>
  ({ id, entry_id: 'e' + id, lot_number: lot, lot_key: lotKey(lot), fin_year: fy, kg, qty: null, taka, status, party, received_date: rec })
const O = (id: string, lot: string, party: string, day: string, kg = 10, x: any = {}) =>
  ({ id, order_number: 'DYE26-' + id, lot_no: lot, party, created_at: day + 'T06:00:00Z', qty_kg: kg, no_of_taka: 1, status: 'in-process', ...x })

test('lot number part: same as SQL df_lot_key', () => {
  assert.equal(lotKey('SN2627/13365'), '13365')
  assert.equal(lotKey('10766 C'), '10766')
  assert.equal(lotKey(' 591 B '), '591')
  assert.equal(lotKey('10766-C'), '10766')
  assert.equal(lotKey('SN20SJ/14237'), '14237')
  assert.equal(lotKey('00125'), '125')
  assert.equal(lotKey('REGULAR'), null)
  assert.equal(lotKey('AB12CD'), null)
  assert.equal(lotKey(''), null)
})

test('part letter and year from the lot text', () => {
  assert.deepEqual(parseLot('10766 C'), { key: '10766', part: 'C', year: null })
  assert.deepEqual(parseLot('SN2627/13365'), { key: '13365', part: null, year: '26-27' })
  assert.deepEqual(parseLot('SN20SJ/14237'), { key: '14237', part: null, year: null })   // 20 → SJ is not a year
  assert.deepEqual(parseLot('SN9900/7'), { key: '7', part: null, year: '99-00' })
})

test('financial year 1 April – 31 March, India time', () => {
  assert.equal(finYearOf('2026-03-31'), '25-26')
  assert.equal(finYearOf('2026-04-01'), '26-27')
  assert.equal(finYearOf('2026-03-31T19:00:00Z'), '26-27')   // 1 April 00:30 in India
  assert.equal(finYearOf('2099-12-31'), '99-00')
})

const lots = [L('a', '125', '26-27', 'CKU', '2027-03-10', 500), L('b', '125', '27-28', 'CKU', '2027-05-02', 300), L('c', '12597', '26-27', 'CKU', '2026-12-01')]
const idx = indexLots(lots as any)

test('plain number: newest lot received on or before the order day', () => {
  assert.equal(matchOrder(O('1', '125', 'CKU', '2027-04-10'), idx).lot?.id, 'a')
  const may = matchOrder(O('2', '125', 'CKU', '2027-05-20'), idx)
  assert.equal(may.lot?.id, 'b'); assert.equal(may.choices.length, 2)       // two years — marked to check
  assert.equal(matchOrder(O('3', '125', 'CKU', '2027-03-01'), idx).reason, 'received_later')
})

test('year in the lot text wins, and the year picked by hand', () => {
  assert.equal(matchOrder(O('4', 'SN2627/125', 'CKU', '2027-05-20'), idx).lot?.id, 'a')
  assert.equal(matchOrder(O('5', 'SN2829/125', 'CKU', '2027-05-20'), idx).reason, 'not_in_greige')
  const p = matchOrder(O('6', '125', 'CKU', '2027-05-20'), idx, { order_id: '6', picked_year: '26-27' })
  assert.equal(p.lot?.id, 'a'); assert.equal(p.picked, true); assert.equal(p.choices.length, 2)   // can still be changed
  assert.equal(matchOrder(O('6', '125', 'CKU', '2027-05-20'), idx, { order_id: '6', picked_year: '24-25' }).lot?.id, 'b')   // no such year → automatic
})

test('party must match; part letter is the same lot', () => {
  const m = matchOrder(O('7', '12597', 'FWW', '2026-12-18'), idx)
  assert.equal(m.reason, 'party_differs'); assert.match(m.detail, /is CKU · order is FWW/)
  assert.equal(matchOrder(O('8', '12597', ' cku ', '2026-12-18'), idx).lot?.id, 'c')
  assert.equal(matchOrder(O('8b', '12597', 'C.K.U', '2026-12-18'), idx).lot?.id, 'c')      // symbols ignored too
  const c = matchOrder(O('9', '12597 C', 'CKU', '2026-12-18'), idx)
  assert.equal(c.lot?.id, 'c'); assert.equal(c.part, 'C')
  assert.equal(matchOrder(O('10', '', 'CKU', '2026-12-18'), idx).reason, 'no_lot')
  assert.equal(matchOrder(O('11', 'REGULAR', 'CKU', '2026-12-18'), idx).reason, 'unreadable')
  assert.equal(matchOrder(O('12', '999', 'CKU', '2026-12-18'), idx).reason, 'not_in_greige')
})

test('cancelled orders take nothing; partly cancelled take what goes on', () => {
  assert.deepEqual(orderShare(O('x', '1', 'A', '2026-12-01', 100, { status: 'cancelled', cancelled_kg: 100 }) as any), { kg: 0, mtr: 0, taka: 0 })
  assert.equal(orderShare(O('y', '1', 'A', '2026-12-01', 100, { cancelled_kg: 40, no_of_taka: 5 }) as any).kg, 60)
  assert.equal(orderShare(O('y', '1', 'A', '2026-12-01', 100, { cancelled_kg: 40, no_of_taka: 5 }) as any).taka, 3)
})

test('balance per lot: in use, used up, over-used, recheck', () => {
  const ls = [L('p', '13365', '26-27', 'CKU', '2026-12-15', 230, 8), L('q', '13364', '26-27', 'CKU', '2026-12-15', 371.4, 12), L('r', '1', '26-27', 'CKU', '2026-12-15', 50), L('s', '2', '26-27', 'CKU', '2026-12-15', 50, 2, 'recheck'), L('t', '3', '26-27', 'CKU', '2026-12-15')]
  const os = [O('15', '13365', 'CKU', '2026-12-15', 117, { no_of_taka: 4 }), O('22', 'SN2627/13365', 'CKU', '2026-12-15', 56, { no_of_taka: 2 }),
    O('16', '13364', 'CKU', '2026-12-15', 371.4), O('20', '1', 'CKU', '2026-12-16', 60), O('21', '2', 'CKU', '2026-12-16', 5),
    O('23', '13365', 'CKU', '2026-12-16', 40, { status: 'cancelled', cancelled_kg: 40 })]
  const { use, byOrder } = matchAll(os as any, ls as any)
  const b = (id: string) => lotBalance(ls.find(l => l.id === id) as any, use.get(id))
  assert.equal(b('p').kg, 57); assert.equal(b('p').taka, 2); assert.equal(b('p').state, 'inuse')
  assert.deepEqual(b('p').used.orders.map(o => o.order_number), ['DYE26-15', 'DYE26-22'])     // the cancelled one is not listed
  assert.equal(b('q').state, 'usedup'); assert.equal(b('r').state, 'over'); assert.equal(b('s').state, 'recheck'); assert.equal(b('t').state, 'unused')
  assert.equal(byOrder.get('23')?.lot?.id, 'p')
})

test('step due time: counts nights, skips Sundays and holidays (India time)', () => {
  const off = new Set(['2026-12-20', '2026-12-25'])   // Sun 20/12, Fri 25/12
  // Sat 19/12 18:00 IST + 24 h → Sat 6 h, Sunday skipped, Mon 18 h → Mon 21/12 18:00 IST
  const due = addHoursSkipping('2026-12-19T12:30:00Z', 24, off)
  assert.equal(new Date(due).toISOString(), '2026-12-21T12:30:00.000Z')
  // Thu 24/12 22:00 IST + 6 h → 2 h Thu, Fri holiday, 4 h Sat → Sat 26/12 04:00 IST
  assert.equal(new Date(addHoursSkipping('2026-12-24T16:30:00Z', 6, off)).toISOString(), '2026-12-25T22:30:00.000Z')
})
