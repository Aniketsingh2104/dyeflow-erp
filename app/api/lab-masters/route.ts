/**
 * /api/lab-masters — Branch & Unit Master (Setup → Branch & Unit Master),
 * used by Lab → Indent.
 *
 * GET  → { units, branches, members }  (members carry branch_name)
 * POST { action }   admin, or Edit on '/setup/branch-unit-master'
 *   save_unit    { id?, name, is_active? }
 *   save_branch  { id?, name, is_active? }
 *   save_member  { id?, branch_id, name, email?, mobile?, designation?, is_active? }
 *   delete_unit / delete_branch / delete_member  { id }
 *
 * One person belongs to ONE branch (name is unique, ignoring case / spaces),
 * so picking the person on an indent fills the branch.
 */
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbInsert, dbUpdate, dbDelete, auditLog } from '@/lib/supabase'
import { loadLabMasters, noLabMasterTable as noTable, cleanName as clean } from '@/lib/labMasters'

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
const same = (a: any, b: any) => clean(a).toLowerCase() === clean(b).toLowerCase()

export async function GET(req: NextRequest) {
  { const g = await guard(req, 'lab-masters', 'GET'); if (g.deny) return g.deny }
  const r = await loadLabMasters()
  if (r.error) return bad(r.error, 500)
  return NextResponse.json({ ok: true, units: r.units, branches: r.branches, members: r.members })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  { const g = await guard(req, 'lab-masters', body.action); if (g.deny) return g.deny }
  const { action } = body
  const now = new Date().toISOString()

  if (action === 'save_unit' || action === 'save_branch') {
    const table = action === 'save_unit' ? 'lab_units' : 'lab_branches'
    const what = action === 'save_unit' ? 'Unit' : 'Branch'
    const name = clean(body.name)
    if (!name) return bad(`${what} name is required.`)
    const { data: all, error } = await dbSelect<any>(table, {}, 'id,name,sort_order')
    if (error) return bad(noTable(error), 500)
    if ((all || []).some((x: any) => same(x.name, name) && x.id !== body.id)) return bad(`${what} "${name}" already exists.`, 409)
    const row: Record<string, any> = { name, updated_at: now }
    if (body.is_active !== undefined) row.is_active = !!body.is_active
    if (body.id) {
      const { error: e } = await dbUpdate(table, { id: body.id }, row)
      if (e) return bad(e, 500)
    } else {
      row.sort_order = Math.max(0, ...(all || []).map((x: any) => x.sort_order || 0)) + 1
      const { error: e } = await dbInsert(table, row)
      if (e) return bad(e, 500)
    }
    await auditLog({ action: body.id ? 'update' : 'create', entity_type: table, entity_id: body.id || name, new_value: name })
    return NextResponse.json({ ok: true })
  }

  if (action === 'save_member') {
    const name = clean(body.name)
    if (!name) return bad('Person name is required.')
    if (!body.branch_id) return bad('Pick the branch.')
    const email = clean(body.email).toLowerCase()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad('Email address is not valid.')
    const mobile = clean(body.mobile)
    if (mobile && !/^\+?[\d\s-]{10,15}$/.test(mobile)) return bad('Mobile number is not valid (10 digits, optionally with +91).')
    const { data: all, error } = await dbSelect<any>('lab_branch_members', {}, 'id,name,branch_id')
    if (error) return bad(noTable(error), 500)
    const dup = (all || []).find((x: any) => same(x.name, name) && x.id !== body.id)
    if (dup) {
      const { data: br } = await dbSelect<any>('lab_branches', { id: `eq.${dup.branch_id}`, limit: '1' }, 'name')
      return bad(`"${name}" is already in branch ${br?.[0]?.name || '—'} — one person can be in one branch only.`, 409)
    }
    const row: Record<string, any> = {
      branch_id: body.branch_id, name, email: email || null, mobile: mobile || null,
      designation: clean(body.designation) || null, updated_at: now,
    }
    if (body.is_active !== undefined) row.is_active = !!body.is_active
    const { error: e } = body.id ? await dbUpdate('lab_branch_members', { id: body.id }, row) : await dbInsert('lab_branch_members', row)
    if (e) return bad(e, 500)
    await auditLog({ action: body.id ? 'update' : 'create', entity_type: 'lab_branch_member', entity_id: body.id || name, new_value: name })
    return NextResponse.json({ ok: true })
  }

  if (action === 'delete_unit' || action === 'delete_branch' || action === 'delete_member') {
    if (!body.id) return bad('id required')
    const table = action === 'delete_unit' ? 'lab_units' : action === 'delete_branch' ? 'lab_branches' : 'lab_branch_members'
    if (action === 'delete_branch') {
      const { data: m } = await dbSelect<any>('lab_branch_members', { branch_id: `eq.${body.id}`, limit: '1' }, 'id')
      if (m?.length) return bad('This branch still has people — move or delete them first, or switch the branch off.', 409)
    }
    const { error } = await dbDelete(table, { id: body.id })
    if (error) return bad(error, 500)
    await auditLog({ action: 'delete', entity_type: table, entity_id: body.id })
    return NextResponse.json({ ok: true })
  }

  return bad('Unknown action')
}
