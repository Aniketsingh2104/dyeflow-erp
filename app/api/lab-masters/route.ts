/**
 * /api/lab-masters — Branch & Unit Master (Setup → Branch & Unit Master),
 * used by Lab → Indent.
 *
 * GET  → { units, branches, members }  (members carry branch_name)
 * POST { action }   admin, or Edit on '/setup/branch-unit-master'
 *   save_unit    { id?, name, is_active?, head_name?, head_email? }
 *   save_branch  { id?, name, is_active? }
 *   save_branch  also { address?, remarks? }
 *   save_designation { id?, name, is_active? }   (rename also renames it on the people)
 *   save_member  { id?, branch_id, name, email?, mobile?, designation? (from Designation Master), is_active? }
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
  return NextResponse.json({ ok: true, units: r.units, branches: r.branches, members: r.members, designations: r.designations })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  { const g = await guard(req, 'lab-masters', body.action); if (g.deny) return g.deny }
  const { action } = body
  const now = new Date().toISOString()

  if (action === 'save_unit' || action === 'save_branch' || action === 'save_designation') {
    const table = action === 'save_unit' ? 'lab_units' : action === 'save_branch' ? 'lab_branches' : 'lab_designations'
    const what = action === 'save_unit' ? 'Unit' : action === 'save_branch' ? 'Branch' : 'Designation'
    const name = clean(body.name)
    if (!name) return bad(`${what} name is required.`)
    const { data: all, error } = await dbSelect<any>(table, {}, 'id,name,sort_order')
    if (error) return bad(noTable(error), 500)
    if ((all || []).some((x: any) => same(x.name, name) && x.id !== body.id)) return bad(`${what} "${name}" already exists.`, 409)
    const row: Record<string, any> = { name, updated_at: now }
    if (body.is_active !== undefined) row.is_active = !!body.is_active
    if (action === 'save_unit') {
      // unit head: gets the Lab approve / reject mails and the morning summary (section 34)
      if (body.head_name !== undefined) row.head_name = clean(body.head_name) || null
      if (body.head_email !== undefined) {
        const em = clean(body.head_email).toLowerCase()
        if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return bad('Unit head email is not valid.')
        row.head_email = em || null
      }
    }
    if (action === 'save_branch') {
      if (body.address !== undefined) row.address = String(body.address || '').trim() || null
      if (body.remarks !== undefined) row.remarks = String(body.remarks || '').trim() || null
    }
    const old = body.id ? (all || []).find((x: any) => x.id === body.id) : null
    if (body.id) {
      const { error: e } = await dbUpdate(table, { id: body.id }, row)
      if (e) return bad(e, 500)
    } else {
      row.sort_order = Math.max(0, ...(all || []).map((x: any) => x.sort_order || 0)) + 1
      const { error: e } = await dbInsert(table, row)
      if (e) return bad(e, 500)
    }
    // a renamed designation is renamed on its people too
    if (action === 'save_designation' && old && old.name !== name) {
      const { data: ppl } = await dbSelect<any>('lab_branch_members', {}, 'id,designation')
      for (const p of ppl || []) if (same(p.designation, old.name)) await dbUpdate('lab_branch_members', { id: p.id }, { designation: name, updated_at: now })
    }
    await auditLog({ action: body.id ? 'update' : 'create', entity_type: table, entity_id: body.id || name, old_value: old?.name, new_value: name })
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
    // designation: only from Designation Master
    let designation: string | null = null
    if (clean(body.designation)) {
      const { data: ds, error: dErr } = await dbSelect<any>('lab_designations', {}, 'name,is_active')
      if (dErr) return bad(noTable(dErr), 500)
      const hit = (ds || []).find((x: any) => same(x.name, body.designation))
      if (!hit) return bad(`Designation "${clean(body.designation)}" is not in Designation Master — add it there first.`)
      designation = hit.name
    }
    const { data: all, error } = await dbSelect<any>('lab_branch_members', {}, 'id,name,branch_id')
    if (error) return bad(noTable(error), 500)
    const dup = (all || []).find((x: any) => same(x.name, name) && x.id !== body.id)
    if (dup) {
      const { data: br } = await dbSelect<any>('lab_branches', { id: `eq.${dup.branch_id}`, limit: '1' }, 'name')
      return bad(`"${name}" is already in branch ${br?.[0]?.name || '—'} — one person can be in one branch only.`, 409)
    }
    const row: Record<string, any> = {
      branch_id: body.branch_id, name, email: email || null, mobile: mobile || null,
      designation, updated_at: now,
    }
    if (body.is_active !== undefined) row.is_active = !!body.is_active
    const { error: e } = body.id ? await dbUpdate('lab_branch_members', { id: body.id }, row) : await dbInsert('lab_branch_members', row)
    if (e) return bad(e, 500)
    await auditLog({ action: body.id ? 'update' : 'create', entity_type: 'lab_branch_member', entity_id: body.id || name, new_value: name })
    return NextResponse.json({ ok: true })
  }

  if (action === 'delete_unit' || action === 'delete_branch' || action === 'delete_member' || action === 'delete_designation') {
    if (!body.id) return bad('id required')
    const table = action === 'delete_unit' ? 'lab_units' : action === 'delete_branch' ? 'lab_branches'
      : action === 'delete_designation' ? 'lab_designations' : 'lab_branch_members'
    if (action === 'delete_designation') {
      const { data: d } = await dbSelect<any>('lab_designations', { id: `eq.${body.id}`, limit: '1' }, 'name')
      const { data: ppl } = await dbSelect<any>('lab_branch_members', {}, 'designation')
      const n = (ppl || []).filter((p: any) => d?.[0] && same(p.designation, d[0].name)).length
      if (n) return bad(`${n} person(s) have this designation — change them first, or switch it off.`, 409)
    }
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
