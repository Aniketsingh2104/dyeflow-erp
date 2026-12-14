// Automatic checks of the Lab rules (D4) — run with:  npm test
// Each test is one rule the factory relies on; if a change breaks one, this
// says which, before the change goes live.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDmy, oddDate } from '@/components/SheetCell'
import { labNoKey, sameLabNo } from '@/lib/labNo'
import { addWork, plannedDates, currentTask, workDaysFrom } from '@/lib/labPlan'
import { scopeOf, labVisible, orderVisible, scopeLabel } from '@/lib/scope'
import { costRecipe, unitOf } from '@/components/RecipeCost'
import { cleanList, EMAIL_RE } from '@/lib/mailer'
import { linkToken, currentToken, hashToken } from '@/lib/labLinks'

const D = (y: number, m: number, d: number) => new Date(y, m - 1, d)
const ist = (d: Date | null) => d ? new Date(d.getTime() + 5.5 * 3600000).toISOString().slice(0, 16) : null

test('short dates: typed without a year → the date closest to today', () => {
  const t = D(2026, 12, 14)
  assert.equal(parseDmy('5-1', t), '2027-01-05')
  assert.equal(parseDmy('12/12', t), '2026-12-12')
  assert.equal(parseDmy('15', t), '2026-12-15')
  assert.equal(parseDmy('1212', t), '2026-12-12')
  assert.equal(parseDmy('5', D(2026, 12, 28)), '2027-01-05')
  assert.equal(parseDmy('28', D(2027, 1, 2)), '2026-12-28')
  assert.equal(parseDmy('20-6', t), '2026-06-20')
})
test('short dates: full dates, bad dates, empty', () => {
  const t = D(2026, 12, 14)
  assert.equal(parseDmy('12/12/25', t), '2025-12-12')
  assert.equal(parseDmy('01012027', t), '2027-01-01')
  assert.equal(parseDmy('2026-03-04', t), '2026-03-04')
  assert.equal(parseDmy('31/02', t), null)
  assert.equal(parseDmy('abc', t), null)
  assert.equal(parseDmy('', t), '')
})
test('odd dates ask before saving', () => {
  const t = D(2026, 12, 14)
  assert.equal(oddDate('2026-11-01', t), '')
  assert.match(oddDate('2025-12-12', t), /days ago/)
  assert.match(oddDate('2028-01-01', t), /days ahead/)
})

test('Lab Number matching: only letters and digits count', () => {
  assert.equal(labNoKey('L-1850'), 'L1850')
  assert.ok(sameLabNo('L-1850', 'l 1850'))
  assert.ok(sameLabNo('LN-0001', 'LN0001'))
  assert.ok(!sameLabNo('L-1850', 'L-18501'))
  assert.ok(!sameLabNo('', ''))
})

const wd = workDaysFrom({ holidays: ['2026-12-25'], sundayOff: true })
test('working days skip Sundays and holidays, keep the time', () => {
  assert.equal(ist(addWork('2026-12-12T11:30:00Z', 1, wd)), '2026-12-14T17:00')   // Sat → Mon
  assert.equal(ist(addWork('2026-12-24T04:30:00Z', 1, wd)), '2026-12-26T10:00')   // Thu → Sat (25th holiday)
  assert.equal(ist(addWork('2026-12-24T04:30:00Z', 2, wd)), '2026-12-28T10:00')
  assert.equal(ist(addWork('2026-12-12T11:30:00Z', 1, null)), '2026-12-13T17:00') // no work days given → every day
  assert.equal(addWork(null, 1, wd), null)
})

const st = { requested_overdue_days: '2', issue_reply_overdue_days: '1', fabric_received_days: '1', delivery_date_days: '1', first_submission_days: '1', lab_approval_days: '1', dispatch_days: '1', dispatch_receive_days: '3' }
const base = { id: 'LR-1', created_at: '2026-11-30T05:00:00Z', dispatch_id: null as any }
test('stage: waiting on Lab Requested, or on an issue', () => {
  assert.match(currentTask({ ...base, confirmed: false }, [], st, wd)!.stage, /Check-in — Sample Received \+ Parameters OK/)
  assert.match(currentTask({ ...base, confirmed: false, sample_received: true }, [], st, wd)!.stage, /Check-in — Parameters OK/)
  const open = [{ request_id: 'LR-1', status: 'open', created_at: '2026-12-01T05:00:00Z' }]
  assert.equal(currentTask({ ...base, confirmed: false }, open, st, wd)!.waitingOn, 'Unit / branch')
  assert.equal(currentTask({ ...base, confirmed: false }, [{ ...open[0], status: 'replied' }], st, wd)!.waitingOn, 'Lab')
})
test('stage: through Lab FMS', () => {
  const f = { ...base, confirmed: true, confirmed_at: '2026-12-01T05:00:00Z' }
  assert.equal(currentTask({ ...f, fms_data: { fabricRequired: 'Yes', fabricRequiredSupervisor: 'Kundan' } }, [], st, wd)!.waitingOn, 'Kundan')
  assert.match(currentTask({ ...f, fms_data: {} }, [], st, wd)!.stage, /Chart No/)
  assert.match(currentTask({ ...f, fms_data: { chartNumber: 'C1', deliveryDate: '2026-12-03' } }, [], st, wd)!.stage, /1st Submission/)
})
test('stage: lab dip sent / received / decided', () => {
  const s = { ...base, confirmed: true, confirmed_at: '2026-12-01T05:00:00Z', fms_data: { chartNumber: 'C1', deliveryDate: '2026-12-02', firstSubmissionAt: '2026-12-08T05:00:00Z' } }
  assert.equal(currentTask(s, [], st, wd)!.stage, 'Lab dip not sent')
  const sent = { ...s, dispatch_id: 'LD-1', _dispatch: { sent_at: '2026-12-09T05:00:00Z', received_at: null, sent_to_name: 'Rahul' } }
  const t = currentTask(sent, [], st, wd)!
  assert.match(t.stage, /receipt not confirmed/); assert.equal(t.waitingOn, 'Rahul')
  assert.equal(ist(t.planned), '2026-12-12T10:30')                                  // Wed + 3 working days
  const rec = { ...sent, _dispatch: { ...sent._dispatch, received_at: '2026-12-11T05:00:00Z' } }
  assert.match(currentTask(rec, [], st, wd)!.stage, /Approval/)                         // rows from before Dispatch to Party
  assert.equal(ist(plannedDates(rec, st, wd).approval), '2026-12-12T10:30')           // received + 1
  const recP = { ...rec, party_dispatch_id: null }
  const tp = currentTask(recP, [], { ...st, party_dispatch_days: '1' }, wd)!
  assert.equal(tp.stage, 'Not dispatched to party'); assert.equal(tp.waitingOn, 'Rahul')
  assert.equal(ist(tp.planned), '2026-12-12T10:30')                                   // received Fri + 1 working day
  const party = { ...recP, party_dispatch_id: 'PD-1', _party: { dispatched_at: '2026-12-14T05:00:00Z' } }
  assert.match(currentTask(party, [], st, wd)!.stage, /Approval/)
  assert.equal(ist(plannedDates(party, st, wd).approval), '2026-12-15T10:30')         // approval counts from the dispatch to the party
  assert.equal(currentTask({ ...rec, fms_data: { ...rec.fms_data, labDecision: 'approved' } }, [], st, wd), null)
  assert.equal(currentTask({ ...base, cancelled: true }, [], st, wd), null)
  // rows from before dispatch existed (no dispatch_id field) keep the old rule
  const old: any = { ...s }; delete old.dispatch_id
  assert.match(currentTask(old, [], st, wd)!.stage, /Approval/)
})

test('Data access: units, parties, branches combine with AND', () => {
  assert.equal(scopeOf({ role: 'admin', permissions: { scope: { units: ['CKU'] } } }), null)
  assert.equal(scopeOf({ role: 'user', permissions: { scope: { units: [], parties: [], branches: [] } } }), null)
  const sc = scopeOf({ role: 'user', permissions: { scope: { units: ['CKU'], parties: ['Silver Traq'], branches: [] } } })!
  assert.ok(labVisible(sc, { unit: 'cku', party: 'SILVERTRAQ' }))
  assert.ok(!labVisible(sc, { unit: 'EMB', party: 'SILVERTRAQ' }))
  assert.ok(!labVisible(sc, { unit: 'CKU', party: 'Other' }))
  assert.ok(orderVisible(sc, { party: 'CKU', sub_party: 'Silver-Traq' }))
  const br = scopeOf({ role: 'user', permissions: { scope: { branches: ['Delhi'] } } })!
  assert.ok(labVisible(br, { unit: 'X', party: 'Y', branch: 'delhi' }))
  assert.ok(!orderVisible(br, { party: 'CKU' }))                                    // orders have no branch
  assert.deepEqual(scopeOf({ role: 'user', scope_mode: 'unit', unit: 'CKU, EMB' })!.units, ['CKU', 'EMB'])   // old logins
  assert.equal(scopeLabel(null), 'Full access')
})

const chem = [{ name: 'Reactive Navy', type: 'Colour', rate: 420 }, { name: 'Salt', type: 'Auxiliary', rate: 8 }, { name: 'Soda Ash', type: 'Auxiliary', rate: 30 }, { name: 'Acid Grey G', type: 'Colour', rate: null }]
test('recipe cost: % and g/L, the worked example', () => {
  const c = costRecipe([{ name: 'Reactive Navy', qty: '2.5' }, { name: 'salt', qty: '60' }, { name: 'Soda Ash', qty: '20 g/l' }], chem, 8)
  assert.equal(c.total.toFixed(2), '19.14'); assert.ok(c.complete)
  assert.deepEqual(c.lines.map(l => l.unit), ['%', 'g/L', 'g/L'])
})
test('recipe cost: missing rate / unknown chemical never count as ₹0', () => {
  const c = costRecipe([{ name: 'Acid Grey G', qty: '0.005' }, { name: 'Salt', qty: '2', unit: '%' }, { name: 'Unknown X', qty: '1' }], chem, 8)
  assert.ok(!c.complete)
  assert.deepEqual(c.lines.map(l => l.problem), ['rate missing', '', 'not in master'])
  assert.equal(c.total.toFixed(2), '0.16')
  assert.equal(unitOf({ name: 'Reactive Navy', qty: '5 gpl' }, chem).unit, 'g/L')
  assert.equal(unitOf({ name: 'Salt', qty: '2%' }, chem).unit, '%')
  assert.equal(unitOf({ name: 'Salt', qty: '2', unit: '%' }, chem).from, 'line')
})

test('mail addresses are cleaned and checked', () => {
  assert.deepEqual(cleanList('A@x.com, b@y.in; bad, a@x.com'), ['a@x.com', 'b@y.in'])
  assert.ok(EMAIL_RE.test('rahul@ginza.com')); assert.ok(!EMAIL_RE.test('rahul@ginza'))
})

test('private links: the same record gives the same link until it expires', () => {
  const exp = new Date(Date.now() + 10 * 86400000).toISOString()
  const t = linkToken('dispatch', 'LD-0001', exp)
  assert.equal(t, linkToken('dispatch', 'LD-0001', exp))
  assert.notEqual(t, linkToken('dispatch', 'LD-0002', exp))
  assert.notEqual(t, linkToken('issue', 'LD-0001', exp))
  assert.equal(currentToken('dispatch', 'LD-0001', exp, hashToken(t)), t)
  assert.equal(currentToken('dispatch', 'LD-0001', exp, 'other-hash'), null)
  assert.equal(currentToken('dispatch', 'LD-0001', new Date(Date.now() + 3600000).toISOString(), hashToken(t)), null)   // under a day left → a new one
})
