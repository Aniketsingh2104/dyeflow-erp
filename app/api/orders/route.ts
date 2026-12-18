import { NextRequest, NextResponse } from 'next/server'
import { assignUnassignedOrders } from '@/lib/supervisorAssign'
import { dbSelect, dbSelectAll, dbInsert, dbUpdate, dbDelete, sb, auditLog } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { refreshOrderStatus } from '@/lib/orderStatus'
import { guard } from '@/lib/access'
import { orderVisible } from '@/lib/scope'
import { createOrder, cleanOrderFields, ORDER_STATUSES } from '@/lib/orderCreate'
import { canonicalCode } from '@/lib/processCodes'
import { deriveMachineMap } from '@/lib/machineMap'
import { rpc, rpcFail } from '@/lib/rpc'
import { ensureTail } from '@/lib/routeTail'
import { SHEET_FIELDS, diffFields, holdText, logOrderChanges, syncSheetRow, normVal, type ChangeLine } from '@/lib/orderChanges'
import { clearHeldPlans, clearDatePlans } from '@/lib/planNumbers'

const BEFORE_COLS = 'id,order_number,status,hold_reason,' + SHEET_FIELDS.join(',')
/** office change lines for one order: the sheet fields that changed, and Hold */
function officeLines(before: any, patch: Record<string, any>, who: { username?: string; id?: string } | null): ChangeLine[] {
  const by = { source: 'office' as const, changed_by: who?.username || null, changed_by_id: who?.id || null, order_id: before.id, order_number: before.order_number }
  const lines: ChangeLine[] = diffFields(before, patch).map(d => ({ ...by, field: d.field, old_value: d.old, new_value: d.now }))
  const st = patch.status ?? before.status
  const reason = 'hold_reason' in patch ? patch.hold_reason : before.hold_reason
  const oldH = holdText(before.status, before.hold_reason), newH = holdText(st, st === 'hold' ? reason : null)
  if (before.order_number && oldH !== newH) lines.push({ ...by, field: 'hold', old_value: oldH, new_value: newH })
  return before.order_number ? lines : []
}
/** the sheet fields of a patch that really changed (to copy onto the order-sheet row) */
const changedSheetValues = (before: any, patch: Record<string, any>) =>
  Object.fromEntries(diffFields(before, patch).map(d => [d.field, patch[d.field]]))

const sameJson = (a: any, b: any) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// Hold since / unhold on / note (section40). Written on their own so Hold and
// Release still work before the SQL is run (then this just does nothing).
const HOLD_CLEAR = { hold_since: null, hold_until: null, hold_note: null }
async function holdMarks(id: string, marks: Record<string, any>) {
  if (Object.keys(marks).length) await dbUpdate('orders', { id }, marks)
}
const dmy = (ymd: string) => ymd.split('-').reverse().join('/')
const firstText = (s: any) => (s === 'approved' ? 'Approved' : s === 'not_ok' ? 'Not OK' : 'Waiting')
// columns of sections 39 / 40, read apart from the main list so it still loads before the SQL is run
const EXTRA_COLS = 'id,high_priority,needs_first_batch,first_batch_state,first_batch_at,first_batch_by,first_batch_note,hold_since,hold_until,hold_note'
const CANCEL_COLS = ',cancelled_at,cancelled_by,cancel_reason,cancel_note,cancelled_kg'   // section41


// GET /api/orders
export async function GET(req: NextRequest) {
  const g = await guard(req, 'orders', 'GET')
  if (g.deny) return g.deny
  const sc = g.user?.scope || null
  const { searchParams } = new URL(req.url)
  const status       = searchParams.get('status')
  const supervisorId = searchParams.get('supervisor_id')
  const party        = searchParams.get('party')
  const orderId      = searchParams.get('id')
  const orderNumber  = searchParams.get('order_number')
  const limit        = searchParams.get('limit')   // none = all orders

  const query: Record<string, string> = { order: 'priority.asc,created_at.desc,id.asc' }
  if (limit) query.limit = limit
  if (status)       query['status']        = `eq.${status}`
  // active=1 → only orders not done yet
  else if (searchParams.get('active') === '1') query['status'] = 'not.in.(done,cancelled)'
  if (supervisorId) query['supervisor_id'] = `eq.${supervisorId}`
  if (party)        query['party']         = `ilike.*${party}*`
  if (orderId)      query['id']            = `eq.${orderId}`
  if (orderNumber)  query['order_number']  = `eq.${orderNumber}`

  // ?changes=DYE26-0002 → what was changed on that order, oldest first (Order Changes)
  const changesOf = searchParams.get('changes')
  if (changesOf) {
    const { data, error } = await dbSelect('order_changes', { order_number: `eq.${changesOf}`, order: 'created_at.asc', limit: '500' },
      'id,field,label,old_value,new_value,changed_by,source,approved_by,created_at')
    if (error) return NextResponse.json({ ok: true, data: [] })   // table not made yet (section38)
    return NextResponse.json({ ok: true, data })
  }

  // ?change_counts=1 → { 'DYE26-0002': 3, … } how many changes each order has (Orders page ✎ n)
  if (searchParams.get('change_counts') === '1') {
    const { data, error } = await dbSelectAll<any>('order_changes', { order: 'id.asc' }, 'order_number')
    if (error) return NextResponse.json({ ok: true, data: {} })   // table not made yet (section38)
    const counts: Record<string, number> = {}
    for (const c of data || []) if (c.order_number) counts[c.order_number] = (counts[c.order_number] || 0) + 1
    return NextResponse.json({ ok: true, data: counts })
  }

  // fields=lab_nos → just id + lab_no (Lab Recipe page suggestion list)
  if (searchParams.get('fields') === 'lab_nos') {
    const { data, error } = await dbSelect('orders', { ...query, lab_no: 'not.is.null' }, 'id,lab_no,party,sub_party')
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, data: (data || []).filter((o: any) => orderVisible(sc, o)).map((o: any) => ({ id: o.id, lab_no: o.lab_no })) })
  }

  const { data, error } = await dbSelect(
    'orders', query,
    'id,order_number,challan_no,party,article,color,shade_group,blend,' +
    'qty_kg,qty_mtr,no_of_taka,gsm,width,lab_no,lot_no,sub_party,sales_person,' +
    'type_of_finish,type_of_packing,delivery_date,' +
    'status,supervisor_id,machine_id,process_route,planned_dates,hold_reason,' +
    'hold_approval,remarks,priority,dyeing_fob,rolling_fob,' +
    'supervisor_confirmed,supervisor_confirmed_at,process_machines,' +
    'lab_recheck,lab_recheck_at,lab_receive,lab_receive_at,greige_check,greige_check_at,greige_recheck_fail_reason,' +
    'created_at,updated_at,supervisors(id,name),machines(id,name,capacity)'
  )
  if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
  // ⚑ high priority, 1st batch approval, hold since / unhold on / note
  const exOr = '(high_priority.is.true,needs_first_batch.is.true,first_batch_state.not.is.null,hold_since.not.is.null,hold_until.not.is.null,hold_note.not.is.null'
  let ex = await dbSelect('orders', { or: exOr + ',cancelled_at.not.is.null)', limit: '5000' }, EXTRA_COLS + CANCEL_COLS)
  if (ex.error) ex = await dbSelect('orders', { or: exOr + ')', limit: '5000' }, EXTRA_COLS)
  if (ex.error) ex = await dbSelect('orders', { high_priority: 'is.true', limit: '5000' }, 'id,high_priority')
  const xm = new Map(((ex.data as any[]) || []).map(o => [o.id, o]))
  const rows = (data || []).map((o: any) => {
    const x: any = xm.get(o.id) || {}
    return { ...o, high_priority: !!x.high_priority, needs_first_batch: !!x.needs_first_batch,
      first_batch_state: x.first_batch_state || null, first_batch_at: x.first_batch_at || null,
      first_batch_by: x.first_batch_by || null, first_batch_note: x.first_batch_note || null,
      hold_since: x.hold_since || null, hold_until: x.hold_until || null, hold_note: x.hold_note || null,
      cancelled_at: x.cancelled_at || null, cancelled_by: x.cancelled_by || null, cancel_reason: x.cancel_reason || null,
      cancel_note: x.cancel_note || null, cancelled_kg: x.cancelled_kg ?? null }
  })
  // Data access (User Management): a restricted login gets only its units / parties
  return NextResponse.json({ ok: true, data: sc ? rows.filter((o: any) => orderVisible(sc, o)) : rows })
}

// POST /api/orders — who may do what: lib/access.ts (POLICY.orders)
export async function POST(req: NextRequest) {
  const body = await req.json()
  // The browser's "_user" label is ignored: the audit log always records the
  // signed-in user (lib/supabase.ts auditLog).
  const { action, _user: _ignored, ...payload } = body
  const _user = undefined
  const g = await guard(req, 'orders', action)
  if (g.deny) return g.deny

  if (action === 'create') {
    const { data, error } = await createOrder(payload)
    if (error) return NextResponse.json({ ok: false, error }, { status: error.includes('required') || error.startsWith('Unknown') ? 400 : 500 })
    return NextResponse.json({ ok: true, data })
  }

  if (action === 'update') {
    const { id } = payload
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    // Only known order columns are written (order number, ids, dates … are never taken from the browser)
    const patch: Record<string, any> = cleanOrderFields(payload)
    if (patch.status !== undefined && !ORDER_STATUSES.includes(patch.status)) {
      return NextResponse.json({ ok: false, error: `Unknown status "${patch.status}"` }, { status: 400 })
    }
    if (!Object.keys(patch).length) return NextResponse.json({ ok: false, error: 'Nothing to update' }, { status: 400 })
    const { data: cur } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' },
      BEFORE_COLS + ',supervisor_id,hold_approval,process_route,process_machines')
    const before = cur?.[0]
    if (!before) return NextResponse.json({ ok: false, error: 'Order not found' }, { status: 404 })

    // Route / machines changed after the order was split: allowed only while
    // none of its batches has started — then the batches follow the new route
    // (df_change_route, all-or-nothing). Once one has started it is locked.
    // An empty route and "no route" count as the same.
    const routeOf = (r: any): string[] => Array.isArray(r) ? r.map((c: string) => canonicalCode(c)).filter(Boolean) : []
    const machinesOf = (m: any) => (m && typeof m === 'object' && Object.keys(m).length ? m : null)
    // a route always ends (Qa →) Packing → Dispatch — lib/routeTail.ts
    const newRoute = 'process_route' in patch ? ensureTail(routeOf(patch.process_route)) : routeOf(before.process_route)
    const newMachines = 'process_machines' in patch ? machinesOf(patch.process_machines) : machinesOf(before.process_machines)
    const routeChanged = !sameJson(newRoute, routeOf(before.process_route))
    const machinesChanged = !sameJson(newMachines, machinesOf(before.process_machines))
    delete patch.process_route; delete patch.process_machines
    if (routeChanged || machinesChanged) {
      const { data: bs, error: bErr } = await dbSelect('batches', { order_id: `eq.${id}` }, 'id,machine_id')
      if (bErr) return NextResponse.json({ ok: false, error: bErr }, { status: 500 })
      if (bs?.length) {
        const maps: Record<string, any> = {}
        for (const b of bs) maps[b.id] = deriveMachineMap(newRoute, newMachines, b.machine_id || null)
        const r = await rpc<any>('df_change_route', { p_order: id, p_route: newRoute, p_machines: newMachines, p_maps: maps })
        if (r.error) return rpcFail(r)
        // Date Calculator: the route / machines changed → the batches' dates are removed
        await clearDatePlans(Object.keys(maps))
      } else {
        patch.process_route = newRoute
        patch.process_machines = newMachines
      }
    }

    // Status is never typed in by hand: only Hold / Release Hold. Everything
    // else follows the batches (refreshOrderStatus below) — new ⇄ assigned
    // follows the supervisor while nothing is split yet.
    // (one exception: the supervisor confirming the route moves a new /
    // assigned order on to 'splitting' — Route Assignment)
    const confirmingRoute = patch.status === 'splitting' && patch.supervisor_confirmed === true
      && ['new', 'assigned'].includes(before.status)
    if (patch.status !== undefined && patch.status !== 'hold' && !confirmingRoute) delete patch.status
    if (patch.status === 'hold' && patch.hold_approval === undefined) patch.hold_approval = 'Hold'
    if ('supervisor_id' in patch && ['new', 'assigned'].includes(before.status) && !confirmingRoute) {
      patch.status = patch.supervisor_id ? 'assigned' : 'new'
    }
    // Hold: only "Hold" taken off in the edit form (or Release Hold) releases it
    const releasing = before.status === 'hold' && before.hold_approval === 'Hold'
      && 'hold_approval' in patch && patch.hold_approval !== 'Hold'
    if (patch.hold_approval === 'Hold') {
      patch.status = 'hold'
    } else if (releasing) {
      patch.status = (patch.supervisor_id ?? before.supervisor_id) ? 'assigned' : 'new'
      patch.hold_reason = null
    } else if (before.status === 'hold' && patch.status !== undefined) {
      patch.status = 'hold'   // anything else keeps a held order on hold
    }
    // old "1st Batch Approval" value → the needs_first_batch flag
    if (patch.hold_approval === '1st Batch Approval') { patch.needs_first_batch = true; patch.hold_approval = null }
    let needsOld: boolean | null = null
    if ('needs_first_batch' in patch) {
      patch.needs_first_batch = patch.needs_first_batch === true
      const { data: nf } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, 'needs_first_batch')
      needsOld = !!nf?.[0]?.needs_first_batch
      if (needsOld === patch.needs_first_batch) delete patch.needs_first_batch
    }
    if (Object.keys(patch).length) {
      const { error } = await dbUpdate('orders', { id }, patch)
      if (error) return NextResponse.json({ ok: false, error: /needs_first_batch/.test(error) ? 'Run dyeflow-section40-first-batch-hold.sql in the Supabase SQL Editor first.' : error }, { status: 500 })
      // Order Changes + the order-sheet row shows the same values
      const lines = officeLines(before, patch, g.user)
      if ('needs_first_batch' in patch && before.order_number) lines.push({ source: 'office', changed_by: g.user?.username || null, changed_by_id: g.user?.id || null,
        order_id: id, order_number: before.order_number, field: 'first_batch_needed', old_value: needsOld ? 'Yes' : 'No', new_value: patch.needs_first_batch ? 'Yes' : 'No' })
      await Promise.all([logOrderChanges(lines), syncSheetRow(before.order_number, changedSheetValues(before, patch))])
      if (patch.status === 'hold' && before.status !== 'hold') { await holdMarks(id, { hold_since: new Date().toISOString() }); await clearHeldPlans(id) }
      if (releasing) await holdMarks(id, HOLD_CLEAR)
    }

    await auditLog({ username: _user, action: 'edit', entity_type: 'order', entity_id: id,
      ...(before && patch.status && patch.status !== before.status ? { field: 'status', old_value: before.status, new_value: patch.status } : {}) })
    // The form may hold an old status (batches moved since it opened) — work it out again
    await refreshOrderStatus(id)
    return NextResponse.json({ ok: true })
  }

  // ── Priority drag (Orders page) ─────────────────────────────────────────
  // ids = the visible orders in their NEW order. They swap places among the
  // slots they already hold in the full list, so orders hidden by a filter
  // keep their place; then every order gets a clean 1…n and only rows whose
  // number really changed are written (one small PATCH each, no audit per row).
  if (action === 'reorder') {
    const ids: string[] = Array.isArray(payload.ids) ? [...new Set<string>(payload.ids.filter((x: any) => typeof x === 'string'))] : []
    if (!ids.length) return NextResponse.json({ ok: false, error: 'ids required' }, { status: 400 })
    // only orders still running are numbered (a done order's place doesn't matter)
    const { data: all, error } = await dbSelectAll<any>('orders', { status: 'not.in.(done,cancelled)', order: 'priority.asc,created_at.desc,id.asc' }, 'id,priority')
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const known = new Set(all.map(o => o.id))
    const wanted = ids.filter(id => known.has(id))
    const moving = new Set(wanted)
    const slots: number[] = []
    all.forEach((o, i) => { if (moving.has(o.id)) slots.push(i) })
    const next = all.map(o => o.id)
    slots.forEach((slot, k) => { next[slot] = wanted[k] })
    const prio: Record<string, number> = Object.fromEntries(all.map(o => [o.id, o.priority]))
    const changes = next.map((id, i) => ({ id, p: i + 1 })).filter(c => prio[c.id] !== c.p)
    const errors: string[] = []
    for (let i = 0; i < changes.length; i += 10) {
      await Promise.all(changes.slice(i, i + 10).map(async c => {
        const { error: e } = await dbUpdate('orders', { id: c.id }, { priority: c.p })
        if (e) errors.push(e)
      }))
    }
    if (errors.length) return NextResponse.json({ ok: false, error: `${errors.length} order(s) not saved: ${errors[0]}` }, { status: 500 })
    await auditLog({ username: _user, action: 'edit', entity_type: 'order', field: 'priority',
      note: `Priority order changed (${changes.length} order number(s) updated)` })
    return NextResponse.json({ ok: true, changed: changes.length })
  }

  // ⚑ high priority on / off for one or more orders (Orders page)
  if (action === 'set_high_priority') {
    const ids: string[] = Array.isArray(payload.ids) ? [...new Set<string>(payload.ids.filter((x: any) => typeof x === 'string'))] : []
    const value = payload.value === true
    if (!ids.length) return NextResponse.json({ ok: false, error: 'ids required' }, { status: 400 })
    const errors: string[] = []
    for (let i = 0; i < ids.length; i += 10) {
      await Promise.all(ids.slice(i, i + 10).map(async id => {
        const { error: e } = await dbUpdate('orders', { id }, { high_priority: value })
        if (e) errors.push(e)
      }))
    }
    if (errors.length) {
      const msg = /high_priority/.test(errors[0]) ? 'Run dyeflow-section39-high-priority.sql in the Supabase SQL Editor first.' : errors[0]
      return NextResponse.json({ ok: false, error: msg }, { status: 500 })
    }
    await auditLog({ username: _user, action: 'edit', entity_type: 'order', field: 'high_priority',
      note: `${value ? 'Marked' : 'Removed'} high priority on ${ids.length} order(s)` })
    return NextResponse.json({ ok: true })
  }

  // ⏸ Put on hold (Orders page popup): reason (required), note, unhold-on date, for one or more orders
  if (action === 'put_on_hold') {
    const ids: string[] = Array.isArray(payload.ids) ? [...new Set<string>(payload.ids.filter((x: any) => typeof x === 'string'))] : []
    const reason = String(payload.reason || '').trim().slice(0, 200)
    const note = String(payload.note || '').trim().slice(0, 500) || null
    const until = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.until || '')) ? String(payload.until) : null
    if (!ids.length) return NextResponse.json({ ok: false, error: 'ids required' }, { status: 400 })
    if (!reason) return NextResponse.json({ ok: false, error: 'Pick why the order is put on hold' }, { status: 400 })
    const now = new Date().toISOString()
    const errors: string[] = []
    for (const id of ids) {
      const { data: cur } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, BEFORE_COLS + ',hold_approval')
      const before = cur?.[0]
      if (!before) { errors.push(`${id}: order not found`); continue }
      if (['done', 'cancelled'].includes(before.status)) { errors.push(`${before.order_number}: order is ${before.status}`); continue }
      const p = { status: 'hold', hold_approval: 'Hold', hold_reason: reason }
      const { error } = await dbUpdate('orders', { id }, p)
      if (error) { errors.push(`${before.order_number}: ${error}`); continue }
      await holdMarks(id, { ...(before.status === 'hold' ? {} : { hold_since: now }), hold_until: until, hold_note: note })
      await clearHeldPlans(id)   // a held batch loses its machine plan numbers (lib/planNumbers.ts)
      const lines = officeLines(before, p, g.user)
      const extra = [note, until ? `unhold on ${dmy(until)}` : ''].filter(Boolean).join(' · ')
      if (extra) {
        const h = lines.find(l => l.field === 'hold')
        if (h) h.note = extra
        else if (before.order_number) lines.push({ source: 'office', changed_by: g.user?.username || null, changed_by_id: g.user?.id || null,
          order_id: id, order_number: before.order_number, field: 'hold', old_value: holdText(before.status, before.hold_reason), new_value: holdText('hold', reason), note: extra })
      }
      await Promise.all([logOrderChanges(lines), syncSheetRow(before.order_number, changedSheetValues(before, p))])
    }
    const done = ids.length - errors.length
    if (errors.length) return NextResponse.json({ ok: false, done, error: errors.join('\n') }, { status: done ? 207 : 500 })
    return NextResponse.json({ ok: true, done })
  }

  // ✕ Cancel order: waiting batches + the qty not split yet are cancelled, running
  // batches go on (df_cancel_order, section41). Nothing left → status 'cancelled'.
  if (action === 'cancel_order') {
    const { id } = payload
    const reason = String(payload.reason || '').trim().slice(0, 200)
    const note = String(payload.note || '').trim().slice(0, 500)
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    if (!reason) return NextResponse.json({ ok: false, error: 'Pick why the order is cancelled' }, { status: 400 })
    const { data: cur } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, BEFORE_COLS + ',hold_approval')
    const before = cur?.[0]
    if (!before) return NextResponse.json({ ok: false, error: 'Order not found' }, { status: 404 })
    const r = await rpc<any>('df_cancel_order', { p_order: id, p_reason: reason, p_note: note, p_user: g.user?.username || 'system' })
    if (r.error) {
      if (/df_cancel_order/.test(r.error)) return NextResponse.json({ ok: false, error: 'Run dyeflow-section41-cancel-order.sql in the Supabase SQL Editor first.' }, { status: 500 })
      return rpcFail(r)
    }
    const d = r.data || {}
    // Order Changes: the cancel line + the qty (and hold) that changed; the unit's sheet row gets the new qty
    const { data: aftRows } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, BEFORE_COLS)
    const aft = aftRows?.[0] || before
    const changed: Record<string, any> = Object.fromEntries(SHEET_FIELDS.filter(f => normVal(aft[f]) !== normVal(before[f])).map(f => [f, aft[f]]))
    const lines = before.order_number ? officeLines(before, { ...changed, status: aft.status, hold_reason: aft.hold_reason }, g.user) : []
    if (before.order_number) lines.push({ source: 'office', changed_by: g.user?.username || null, changed_by_id: g.user?.id || null,
      order_id: id, order_number: before.order_number, field: 'cancel', old_value: `${normVal(before.qty_kg) || 0} kg`,
      new_value: d.status === 'cancelled' ? `Order cancelled (${d.cancelled_kg} kg) — ${reason}` : `${d.cancelled_kg} kg cancelled — ${reason} · ${d.kept_kg} kg goes on`,
      note: [note, d.removed ? `waiting batch${d.removed > 1 ? 'es' : ''} removed: ${(d.batch_ids || []).join(', ')}` : ''].filter(Boolean).join(' · ') || null })
    await Promise.all([logOrderChanges(lines), syncSheetRow(before.order_number, changed)])
    return NextResponse.json({ ok: true, data: d })
  }

  // ☑ Needs 1st batch approval on / off (⋯ menu)
  if (action === 'set_first_batch_needed') {
    const { id } = payload
    const value = payload.value === true
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { data: cur, error: e1 } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, 'id,order_number,needs_first_batch')
    if (e1) return NextResponse.json({ ok: false, error: 'Run dyeflow-section40-first-batch-hold.sql in the Supabase SQL Editor first.' }, { status: 500 })
    const before = cur?.[0]
    if (!before) return NextResponse.json({ ok: false, error: 'Order not found' }, { status: 404 })
    if (!!before.needs_first_batch === value) return NextResponse.json({ ok: true })
    const { error } = await dbUpdate('orders', { id }, { needs_first_batch: value })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await logOrderChanges([{ source: 'office', changed_by: g.user?.username || null, changed_by_id: g.user?.id || null,
      order_id: id, order_number: before.order_number, field: 'first_batch_needed', old_value: value ? 'No' : 'Yes', new_value: value ? 'Yes' : 'No' }])
    return NextResponse.json({ ok: true })
  }

  // ✓ Approve 1st batch / ✕ Not OK — date, who and why go into Order Changes
  if (action === 'first_batch_decision') {
    const { id } = payload
    const decision = payload.decision
    const reason = String(payload.reason || '').trim().slice(0, 200)
    const note = String(payload.note || '').trim().slice(0, 500)
    if (!id || !['approved', 'not_ok'].includes(decision)) return NextResponse.json({ ok: false, error: 'id and decision required' }, { status: 400 })
    if (decision === 'not_ok' && !reason) return NextResponse.json({ ok: false, error: 'Pick why the 1st batch is not OK' }, { status: 400 })
    const { data: cur, error: e1 } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, 'id,order_number,status,needs_first_batch,first_batch_state')
    if (e1) return NextResponse.json({ ok: false, error: 'Run dyeflow-section40-first-batch-hold.sql in the Supabase SQL Editor first.' }, { status: 500 })
    const o = cur?.[0]
    if (!o) return NextResponse.json({ ok: false, error: 'Order not found' }, { status: 404 })
    if (!o.needs_first_batch) return NextResponse.json({ ok: false, error: `${o.order_number} does not need 1st batch approval.` }, { status: 400 })
    if (o.first_batch_state === 'approved') return NextResponse.json({ ok: false, error: `The 1st batch of ${o.order_number} is already approved.` }, { status: 409 })
    const { data: bs } = await dbSelect('batches', { order_id: `eq.${id}`, limit: '1' }, 'id')
    if (!bs?.length) return NextResponse.json({ ok: false, error: `Split the 1st batch of ${o.order_number} first.` }, { status: 400 })
    const p = { first_batch_state: decision, first_batch_at: new Date().toISOString(), first_batch_by: g.user?.username || null,
      first_batch_note: [reason, note].filter(Boolean).join(' — ') || null }
    const { error } = await dbUpdate('orders', { id }, p)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await logOrderChanges([{ source: 'office', changed_by: g.user?.username || null, changed_by_id: g.user?.id || null,
      order_id: id, order_number: o.order_number, field: 'first_batch', old_value: firstText(o.first_batch_state),
      new_value: decision === 'approved' ? 'Approved' : `Not OK — ${reason}`, note: note || null }])
    await auditLog({ username: _user, action: 'first_batch', entity_type: 'order', entity_id: o.order_number, new_value: p.first_batch_note || decision })
    return NextResponse.json({ ok: true })
  }

  if (action === 'update_planned_dates') {
    const { updates } = payload
    if (!updates?.length) return NextResponse.json({ ok: false, error: 'updates array required' }, { status: 400 })
    if (!Array.isArray(updates) || updates.length > 5000) return NextResponse.json({ ok: false, error: 'updates must be a list (max 5000)' }, { status: 400 })
    // 10 at a time (was one after another — slow for hundreds of orders)
    const errors: string[] = []
    const now = new Date().toISOString()
    const finalOf = (pd: any) => String(pd?.FinalDispatch || pd?.Dispatch || '').slice(0, 10)
    const lines: ChangeLine[] = []
    for (let i = 0; i < updates.length; i += 10) {
      const part = updates.slice(i, i + 10)
      const ids10 = part.map((u: any) => u?.id).filter((x: any) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
      const { data: prev } = ids10.length ? await dbSelect<any>('orders', { id: `in.(${ids10.join(',')})` }, 'id,order_number,planned_dates') : { data: [] as any[] }
      const prevById = new Map((prev || []).map((o: any) => [o.id, o]))
      await Promise.all(part.map(async ({ id, planned_dates }: any) => {
        if (!id || !planned_dates || typeof planned_dates !== 'object' || Array.isArray(planned_dates)) { errors.push(`${id}: bad row`); return }
        const { error } = await dbUpdate('orders', { id }, { planned_dates, updated_at: now })
        if (error) { errors.push(`${id}: ${error}`); return }
        const o: any = prevById.get(id)
        if (o?.order_number && normVal(finalOf(o.planned_dates)) !== normVal(finalOf(planned_dates)))
          lines.push({ order_id: id, order_number: o.order_number, field: 'delivery', old_value: finalOf(o.planned_dates) || null, new_value: finalOf(planned_dates) || null,
            source: 'office', changed_by: g.user?.username || null, changed_by_id: g.user?.id || null, note: 'Date Calculator' })
      }))
    }
    await logOrderChanges(lines)
    if (errors.length) return NextResponse.json({ ok: false, error: `${errors.length} of ${updates.length} not saved — ${errors.slice(0, 3).join('; ')}` }, { status: 500 })
    await auditLog({ username: _user, action: 'edit', entity_type: 'order',
      note: `Planned dates updated for ${updates.length} orders` })
    return NextResponse.json({ ok: true, updated: updates.length })
  }

  if (action === 'delete') {
    // Delete — admin only (checked on the server — lib/auth.ts)
    { const deny = await requireAdmin(req); if (deny) return deny }
    const { id } = payload
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    // one database step (df_delete_order): refused once any batch has started
    // or has faulty / FOB / repair records; waiting batches go with the order
    const r = await rpc<any>('df_delete_order', { p_order: id })
    if (r.error) return rpcFail(r)
    return NextResponse.json({ ok: true, batches: r.data?.batches ?? 0 })
  }

  if (action === 'assign_supervisor') {
    const { id, supervisor_id } = payload
    if (!id || !supervisor_id) return NextResponse.json({ ok: false, error: 'id and supervisor_id required' }, { status: 400 })
    // Only a NEW order becomes 'assigned' — a held / split / running order keeps its status
    const { data: cur } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, 'status')
    const st = cur?.[0]?.status
    const { error } = await dbUpdate('orders', { id }, { supervisor_id, ...(!st || st === 'new' || st === 'assigned' ? { status: 'assigned' } : {}) })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ username: _user, action: 'assign', entity_type: 'order',
      entity_id: id, field: 'supervisor_id', new_value: supervisor_id })
    return NextResponse.json({ ok: true })
  }

  // 👤 Re-assign the supervisor of a split order (Orders page popup, section42):
  //   name    → only the supervisor changes (every page reads it from the order)
  //   steps   → + the steps still to come of each batch (done steps stay)
  //   restart → + the chosen running batches start again (<id>-R in Repairing)
  if (action === 'reassign') {
    const { id, supervisor_id, mode } = payload
    const reason = String(payload.reason || '').trim().slice(0, 200)
    const note = String(payload.note || '').trim().slice(0, 500)
    if (!id || !supervisor_id || !['name', 'steps', 'restart'].includes(mode)) return NextResponse.json({ ok: false, error: 'id, supervisor_id and mode required' }, { status: 400 })
    if (mode !== 'name' && !reason) return NextResponse.json({ ok: false, error: 'Pick why the steps change' }, { status: 400 })
    const { data: cur } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, 'id,order_number,supervisor_id,supervisors(name)')
    const before = cur?.[0]
    if (!before) return NextResponse.json({ ok: false, error: 'Order not found' }, { status: 404 })
    // the new steps: work steps from where the batch is + Qa? → Packing → Dispatch (lib/routeTail.ts)
    const batches = mode === 'steps' && Array.isArray(payload.batches) ? payload.batches
      .filter((b: any) => b && typeof b.id === 'string' && Array.isArray(b.tail))
      .map((b: any) => {
        const work = b.tail.map((c: any) => canonicalCode(String(c))).filter((c: string) => c && !['Qa', 'Packing', 'Dispatch'].includes(c))
        const tail = [...work, ...(b.qa ? ['Qa'] : []), 'Packing', 'Dispatch']
        const map: Record<string, string> = {}
        for (const [k, v] of Object.entries(b.map || {})) if (typeof v === 'string' && v && work.includes(canonicalCode(k))) map[canonicalCode(k)] = v
        return { id: b.id, tail, map }
      }) : []
    if (mode === 'steps' && !batches.length) return NextResponse.json({ ok: false, error: 'No batch steps sent' }, { status: 400 })
    const restart: string[] = mode === 'restart' && Array.isArray(payload.restart) ? payload.restart.filter((x: any) => typeof x === 'string') : []
    if (mode === 'restart' && !restart.length) return NextResponse.json({ ok: false, error: 'Pick the batch(es) that start again' }, { status: 400 })
    const r = await rpc<any>('df_reassign_order', { p_order: id, p_supervisor: supervisor_id, p_mode: mode,
      p_batches: batches, p_restart: restart.length ? restart : null, p_reason: [reason, note].filter(Boolean).join(' — ') || null,
      p_user: g.user?.username || 'system' })
    if (r.error) {
      if (/df_reassign_order/.test(r.error)) return NextResponse.json({ ok: false, error: 'Run dyeflow-section42-reassign.sql in the Supabase SQL Editor first.' }, { status: 500 })
      return rpcFail(r)
    }
    const d = r.data || {}
    // Order Changes: supervisor · the steps of each batch · batches that started again
    const { data: sups } = await dbSelect('supervisors', { id: `eq.${supervisor_id}`, limit: '1' }, 'name')
    const { data: machs } = await dbSelect('machines', { limit: '1000' }, 'id,name')
    const mName = (mid: any) => ((machs || []) as any[]).find(m => m.id === mid)?.name || ''
    const by = { source: 'office' as const, changed_by: g.user?.username || null, changed_by_id: g.user?.id || null, order_id: id, order_number: before.order_number }
    const why = [reason, note].filter(Boolean).join(' — ') || null
    const lines: ChangeLine[] = []
    if (before.supervisor_id !== supervisor_id)
      lines.push({ ...by, field: 'supervisor', old_value: before.supervisors?.name || '—', new_value: sups?.[0]?.name || '—', note: why })
    for (const x of (d.rerouted || []) as any[]) {
      const short = String(x.batch_id || '').replace(String(before.order_number || '') + '-', '')
      const machTxt = (m: any, route: string[]) => route.filter(c => m?.[c]).map(c => `${c}: ${mName(m[c])}`).join(', ')
      const oldR = (x.old_route || []) as string[], newR = (x.new_route || []) as string[]
      if (oldR.join('/') !== newR.join('/') || JSON.stringify(x.old_map || {}) !== JSON.stringify(x.new_map || {}))
        lines.push({ ...by, field: 'route', old_value: `${short}: ${oldR.join(' → ')}${machTxt(x.old_map, oldR) ? ` (${machTxt(x.old_map, oldR)})` : ''}`,
          new_value: `${short}: ${newR.join(' → ')}${machTxt(x.new_map, newR) ? ` (${machTxt(x.new_map, newR)})` : ''}`,
          note: [why, (x.done || []).length ? `done steps kept: ${(x.done || []).join(', ')}` : '', (x.cleared || []).length ? `plan no. cleared: ${(x.cleared || []).join(', ')}` : '',
            x.moved ? `batch moved to ${x.at}` : ''].filter(Boolean).join(' · ') || null })
    }
    for (const x of (d.restarted || []) as any[])
      lines.push({ ...by, field: 'restart', old_value: `${x.batch_id} (at ${x.at || '—'})`, new_value: `starts again as ${x.repair_batch_id} — in Repairing`, note: why })
    await logOrderChanges(lines)
    // Date Calculator: batches whose steps changed (or that started again) lose their dates
    // (a batch that started again is kept as reprocessed — finished, so it has no dates anyway)
    const changedIds = ((d.rerouted || []) as any[]).filter(x => (x.old_route || []).join('/') !== (x.new_route || []).join('/')
      || JSON.stringify(x.old_map || {}) !== JSON.stringify(x.new_map || {})).map(x => x.batch).filter(Boolean)
    await clearDatePlans(changedIds)
    if ((d.restarted || []).length) await refreshOrderStatus(id)
    return NextResponse.json({ ok: true, data: d })
  }

  // Admin button on the Orders page: give every open order without a supervisor
  // the one from the Article → Supervisor Map (lib/supervisorAssign.ts)
  if (action === 'assign_from_map') {
    const r = await assignUnassignedOrders({ note: 'supervisor set from Article → Supervisor Map (Orders page)' })
    return NextResponse.json({ ok: true, ...r })
  }

  if (action === 'update_status') {
    // By hand only Hold and Release Hold — every other status follows the
    // batches. status: 'hold' | 'release' (any other value on a held order is
    // read as a release, for older callers).
    const { id, status, hold_reason } = payload
    if (!id || !status) return NextResponse.json({ ok: false, error: 'id and status required' }, { status: 400 })
    const { data: cur } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, BEFORE_COLS + ',hold_approval,supervisor_id')
    const before = cur?.[0]
    if (!before) return NextResponse.json({ ok: false, error: 'Order not found' }, { status: 404 })
    const wasHold = before.status === 'hold'
    let patch: Record<string, any>
    if (status === 'hold') {
      patch = { status: 'hold', hold_approval: 'Hold', ...(hold_reason !== undefined ? { hold_reason } : {}) }
    } else if (wasHold) {
      patch = { status: before.supervisor_id ? 'assigned' : 'new', hold_reason: hold_reason ?? null,
                ...(before.hold_approval === 'Hold' ? { hold_approval: null } : {}) }
    } else {
      return NextResponse.json({ ok: false, error: 'Only "Hold" and "Release Hold" can be set by hand — the other statuses follow the batches.' }, { status: 400 })
    }
    const { error } = await dbUpdate('orders', { id }, patch)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    if (patch.status === 'hold') { if (!wasHold) { await holdMarks(id, { hold_since: new Date().toISOString() }); await clearHeldPlans(id) } }
    else await holdMarks(id, HOLD_CLEAR)
    await auditLog({ username: _user, action: 'status_change', entity_type: 'order',
      entity_id: id, old_value: before.status, new_value: patch.status })
    await logOrderChanges(officeLines(before, patch, g.user))
    // After a release the order goes straight to where its batches really are
    if (wasHold && patch.status !== 'hold') await refreshOrderStatus(id)
    return NextResponse.json({ ok: true })
  }

  if (action === 'bulk_update') {
    const { ids } = payload
    const patch: Record<string, any> = cleanOrderFields(payload.patch || {})
    // A route change must go through 'update' (it checks the batches)
    delete patch.process_route; delete patch.process_machines
    // by hand only Hold (Release Hold goes through update_status, one by one)
    if (patch.status !== undefined && patch.status !== 'hold') {
      return NextResponse.json({ ok: false, error: 'Only "Hold" can be set here — the other statuses follow the batches.' }, { status: 400 })
    }
    // a supervisor goes through assign_supervisor (it keeps each order's status right)
    delete patch.supervisor_id
    if (!Object.keys(patch).length) return NextResponse.json({ ok: false, error: 'Nothing to update' }, { status: 400 })
    if (!ids?.length) return NextResponse.json({ ok: false, error: 'ids required' }, { status: 400 })
    const errors: string[] = []
    if (patch?.status === 'hold') patch.hold_approval = 'Hold'
    for (const id of ids) {
      const p: Record<string, any> = { ...patch }
      const { data: cur } = await dbSelect('orders', { id: `eq.${id}`, limit: '1' }, BEFORE_COLS + ',hold_approval')
      const before = cur?.[0]
      // Moving an order OFF hold also clears its hold mark
      if (patch?.status && patch.status !== 'hold' && before?.status === 'hold' && before?.hold_approval === 'Hold') p.hold_approval = null
      const { error } = await dbUpdate('orders', { id }, p)
      if (error) { errors.push(error); continue }
      if (p.status === 'hold' && before && before.status !== 'hold') { await holdMarks(id, { hold_since: new Date().toISOString() }); await clearHeldPlans(id) }
      if (before) await Promise.all([logOrderChanges(officeLines(before, p, g.user)), syncSheetRow(before.order_number, changedSheetValues(before, p))])
    }
    if (errors.length) return NextResponse.json({ ok: false, error: errors.join(', ') }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
