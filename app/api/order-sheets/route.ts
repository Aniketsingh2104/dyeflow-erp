/**
 * /api/order-sheets — the list of party order sheets.
 *   GET            → admin / office staff: every sheet; party users and
 *                    other staff: only the sheets ticked for them in
 *                    User Management (allowedSheets)
 *   create / update_rows / toggle_status / delete → admin only
 * Access rules: lib/access.ts
 */
import { NextRequest, NextResponse } from 'next/server'
import { dbSelect, dbSelectAll, dbInsert, dbUpdate, sb, auditLog } from '@/lib/supabase'
import { guard, canUseSheet, isSheetOffice, hasPage } from '@/lib/access'
import { todayIST } from '@/lib/istDate'

export async function GET(req: NextRequest) {
  const g = await guard(req, 'order-sheets', 'GET')
  if (g.deny) return g.deny
  const user = g.user!
  const { searchParams } = new URL(req.url)
  const id = searchParams.get('id')

  if (id) {
    if (!canUseSheet(user, id)) {
      return NextResponse.json({ ok: false, error: "You don't have access to this sheet." }, { status: 403 })
    }
    const { data, error } = await dbSelect('order_sheets', { id: `eq.${id}` })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, data: data[0] || null })
  }

  const { data, error } = await dbSelect('order_sheets', { order: 'created_at.desc' })
  if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
  const mine = (data || []).filter((s: any) => canUseSheet(user, s.id))
  if (searchParams.get('summary') !== '1') return NextResponse.json({ ok: true, data: mine })

  // ?summary=1 → Order Sheets page: each sheet with what is on it now, counted
  // from the sheet rows (not the old saved copy), the unit logins that can open
  // it (office / admin only), and the Lab units + Customer Master for "New sheet".
  const office = user.isAdmin || isSheetOffice(user) || (!user.isParty && hasPage(user, ['/order-sheets'], 'edit'))
  const ids = mine.map((s: any) => s.id)
  const monthStart = new Date(`${todayIST().slice(0, 7)}-01T00:00:00+05:30`).toISOString()   // this month in India
  const [rowsR, unitsR, custR, usersR] = await Promise.all([
    ids.length ? dbSelectAll<any>('order_sheet_rows', { sheet_id: `in.(${ids.join(',')})`, is_batch_row: 'not.is.true' },
      'sheet_id,approval_status,order_number,qty_kg,submitted_on,edit_requested_on,received_at') : Promise.resolve({ data: [] as any[], error: null }),
    dbSelect<any>('lab_units', { limit: '200' }, 'name'),
    office ? dbSelectAll<any>('customers', { is_active: 'not.is.false', order: 'name.asc' }, 'name') : Promise.resolve({ data: [] as any[], error: null }),
    office ? dbSelectAll<any>('dyeflow_users', { is_active: 'not.is.false' }, 'username,permissions') : Promise.resolve({ data: [] as any[], error: null }),
  ])
  if (rowsR.error) return NextResponse.json({ ok: false, error: rowsR.error }, { status: 500 })
  const nos = [...new Set((rowsR.data || []).map((r: any) => r.order_number).filter(Boolean))]
  const openSet = new Set<string>()
  for (let i = 0; i < nos.length; i += 300) {
    const { data: os } = await dbSelect<any>('orders', { order_number: `in.(${nos.slice(i, i + 300).map(n => `"${n}"`).join(',')})`, status: 'not.in.(done,cancelled)', limit: '1000' }, 'order_number')
    for (const o of os || []) openSet.add(o.order_number)
  }
  const units = (unitsR.data || []).map((u: any) => String(u.name || '').trim()).filter(Boolean)
  const unitSet = new Set(units.map(u => u.toLowerCase()))
  const out = mine.map((s: any) => {
    const rs = (rowsR.data || []).filter((r: any) => r.sheet_id === s.id)
    const st = (r: any) => r.approval_status || 'draft'
    const waitFrom = rs.filter((r: any) => ['pending', 'approving', 'edit-request'].includes(st(r)))
      .map((r: any) => st(r) === 'edit-request' ? (r.edit_requested_on || r.submitted_on) : r.submitted_on).filter(Boolean).sort()
    const ord = rs.filter((r: any) => r.order_number)
    const { rows: _old, ...rest } = s
    return { ...rest,
      unitOk: unitSet.has(String(s.assigned_to || '').trim().toLowerCase()),
      rows: { total: rs.length, draft: rs.filter((r: any) => st(r) === 'draft').length, pending: rs.filter((r: any) => ['pending', 'approving'].includes(st(r))).length,
        edits: rs.filter((r: any) => st(r) === 'edit-request').length, rejected: rs.filter((r: any) => st(r) === 'rejected').length, orders: ord.length },
      oldestWait: waitFrom[0] || null,
      lastSent: rs.map((r: any) => r.submitted_on).filter(Boolean).sort().pop() || null,
      orders: { made: ord.length, open: ord.filter((r: any) => openSet.has(r.order_number)).length,
        kg: Math.round(ord.reduce((t: number, r: any) => t + (Number(r.qty_kg) || 0), 0) * 10) / 10,
        thisMonth: ord.filter((r: any) => r.received_at && r.received_at >= monthStart).length },
      logins: office ? (usersR.data || []).filter((u: any) => Array.isArray(u.permissions?.allowedSheets) && u.permissions.allowedSheets.includes(s.id)).map((u: any) => u.username) : [],
    }
  })
  return NextResponse.json({ ok: true, data: out, units, customers: (custR.data || []).map((c: any) => String(c.name || '').trim()).filter(Boolean) })
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const { action, ...payload } = body
  const g = await guard(req, 'order-sheets', action)
  if (g.deny) return g.deny

  if (action === 'create') {
    if (!String(payload.title || '').trim()) return NextResponse.json({ ok: false, error: 'Title required' }, { status: 400 })
    const { data, error } = await dbInsert('order_sheets', {
      title:       String(payload.title).trim(),
      assigned_to: payload.assignedTo || null,
      status:      'Active',
      rows:        Array.isArray(payload.rows) ? payload.rows : [],
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'sheet_create', entity_type: 'order_sheet', entity_id: data?.id, new_value: payload.title })
    return NextResponse.json({ ok: true, data })
  }

  if (action === 'update_rows') {
    const { id, rows } = payload
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { error } = await dbUpdate('order_sheets', { id }, { rows })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  if (action === 'toggle_status') {
    const { id, status } = payload
    if (!id || !['Active', 'Closed'].includes(status)) {
      return NextResponse.json({ ok: false, error: 'id and status (Active/Closed) required' }, { status: 400 })
    }
    const { error } = await dbUpdate('order_sheets', { id }, { status })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: status === 'Closed' ? 'sheet_close' : 'sheet_reopen', entity_type: 'order_sheet', entity_id: id, new_value: status }).catch(() => {})
    return NextResponse.json({ ok: true })
  }

  if (action === 'delete') {
    if (!payload.id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    // its rows go with it (ON DELETE CASCADE) — so never a sheet whose rows became
    // orders (or are being approved): close it instead
    const { data: busy, error: e0 } = await dbSelect<any>('order_sheet_rows',
      { sheet_id: `eq.${payload.id}`, or: '(order_number.not.is.null,approval_status.in.(approving,pending,edit-request))', limit: '1' }, 'id')
    if (e0) return NextResponse.json({ ok: false, error: e0 }, { status: 500 })
    if (busy?.length) return NextResponse.json({ ok: false, error: 'This sheet has orders or rows waiting for approval — close it instead.' }, { status: 409 })
    const { error } = await sb('/order_sheets', {
      method: 'DELETE',
      params: { id: `eq.${payload.id}` },
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'sheet_delete', entity_type: 'order_sheet', entity_id: payload.id })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
