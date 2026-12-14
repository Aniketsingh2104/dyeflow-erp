/**
 * lib/lab/actions/indents.ts — Lab API POST actions: Indents: create, change, close / reopen, delete.
 * Called by app/api/lab/route.ts; returns the answer, or null when the action is not one of these.
 * (Moved out of the route file unchanged — D5.)
 */
import { NextRequest, NextResponse, after } from 'next/server'
import { guard, hasPage } from '@/lib/access'
import { dbSelect, dbSelectAll, dbInsert, dbUpdate, dbDelete, sb, auditLog, currentUsername } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { labNoKey } from '@/lib/labNo'
import { loadHolidays, loadSundayOff } from '@/lib/holidays'
import { linkToken, currentToken, appUrl } from '@/lib/labLinks'
import { mailInFms, mailIssue, mailDispatch, mailDecision, peopleOfIndents } from '@/lib/labMail'
import { partyKey, cleanName, noLabMasterTable } from '@/lib/labMasters'
import { labVisible, scopeLabel, type DataScope } from '@/lib/scope'
import { userKind, addMessage, newToken, hashToken, issueContext, noIssueTable, REPLY_LINK_DAYS } from '@/lib/labIssues'
import { indentPeopleAndParty, visibleLab, requestVisible, withDispatch, DISPATCH_LINK_DAYS, noDispatchTable, workdays, labNumberIndex, notYours, UNIT_ACTIONS, EDIT_PAGE, canEditRequests, noEditRight, CANCEL_REASONS, withOpenIssues, confirmReady, insertWithNextId, LabCtx, withPartyDispatch, PARTY_MODES, noPartyTable } from '@/lib/lab/server'

export async function run(c: LabCtx): Promise<Response | null> {
  const { req, g0, action, id, payload, me, sc } = c
  // ── Indents ──────────────────────────────────────────────────────────────

  if (action === 'create_indent') {
    if (!payload.requestGivenById) return NextResponse.json({ ok: false, error: 'Pick "Request Given By" from the list.' }, { status: 400 })
    const pp = await indentPeopleAndParty(payload)
    if (pp.error) return NextResponse.json({ ok: false, error: pp.error }, { status: 400 })
    if (!labVisible(sc, { unit: payload.unit, party: pp.patch.party_name, branch: pp.patch.branch })) {
      return NextResponse.json({ ok: false, error: `You can only make indents for your own data access (${scopeLabel(sc)}).` }, { status: 403 })
    }
    const { data, error, id: newId } = await insertWithNextId('lab_indents', 'LAB-IND-', 3, {
      unit:              payload.unit,
      quality:           payload.quality,
      num_lab_dip:       parseInt(payload.numberOfLabDip) || 1,
      order_status:      payload.orderStatus,
      remarks:           payload.remarks || null,
      request_image:     payload.requestImage || null,
      closed:            false,
      created_by:        me,
      ...pp.patch,      // party_name, request_given_by(_id), branch
    })
    if (!error) await auditLog({ action: 'create', entity_type: 'lab_indent', entity_id: newId, new_value: `${pp.patch.party_name || ''} · ${payload.quality || ''} · ${payload.numberOfLabDip || 1} dips`.slice(0, 200) })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, data, id: newId })
  }

  if (action === 'update_indent') {
    const patch: Record<string, any> = {}
    // closing needs only Lab edit; changing the indent needs "Lab — edit / cancel requests"
    const onlyClose = Object.keys(payload).every(k => k === 'closed')
    if (!onlyClose && !canEditRequests(g0.user)) return noEditRight()
    const { data: kids } = await dbSelect<any>('lab_requests', { indent_id: `eq.${id}` }, 'id,confirmed,cancelled')
    const inFms = (kids || []).filter((r: any) => r.confirmed)
    if (!onlyClose && inFms.length && ['unit', 'partyName', 'quality'].some(k => payload[k] !== undefined)) {
      const { data: cur0 } = await dbSelect<any>('lab_indents', { id: `eq.${id}`, limit: '1' }, 'unit,party_name,quality')
      const c0 = cur0?.[0] || {}
      const changed = (payload.unit !== undefined && String(payload.unit) !== String(c0.unit || '')) || (payload.quality !== undefined && String(payload.quality).trim() !== String(c0.quality || '').trim())
        || (payload.partyName !== undefined && partyKey(payload.partyName) !== partyKey(c0.party_name))
      if (changed) return NextResponse.json({ ok: false, error: `Unit / Party / Quality can't change any more — ${inFms.map((r: any) => r.id).slice(0, 5).join(', ')} already in Lab FMS.` }, { status: 409 })
    }
    if (!onlyClose && payload.numberOfLabDip !== undefined) {
      const used = (kids || []).filter((r: any) => !r.cancelled).length
      if ((parseInt(payload.numberOfLabDip) || 1) < used) return NextResponse.json({ ok: false, error: `This indent already has ${used} requests — LabDIP can't be less than that.` }, { status: 400 })
    }
    const pp = await indentPeopleAndParty(payload)
    if (pp.error) return NextResponse.json({ ok: false, error: pp.error }, { status: 400 })
    Object.assign(patch, pp.patch)
    if (sc) {
      const { data: cur } = await dbSelect<any>('lab_indents', { id: `eq.${id}`, limit: '1' }, 'unit,party_name,branch')
      const after = { unit: payload.unit ?? cur?.[0]?.unit, party: patch.party_name ?? cur?.[0]?.party_name, branch: patch.branch ?? cur?.[0]?.branch }
      if (!labVisible(sc, after)) return NextResponse.json({ ok: false, error: `Unit / party / person must stay inside your data access (${scopeLabel(sc)}).` }, { status: 403 })
    }
    if (payload.unit              !== undefined) patch.unit               = payload.unit
    if (payload.quality           !== undefined) patch.quality            = payload.quality
    if (payload.numberOfLabDip    !== undefined) patch.num_lab_dip        = parseInt(payload.numberOfLabDip) || 1
    if (payload.orderStatus       !== undefined) patch.order_status       = payload.orderStatus
    if (payload.remarks           !== undefined) patch.remarks            = payload.remarks
    if (payload.requestImage      !== undefined) patch.request_image      = payload.requestImage
    if (payload.closed            !== undefined) patch.closed             = payload.closed
    const { data: before } = await dbSelect<any>('lab_indents', { id: `eq.${id}`, limit: '1' })
    const { error } = await dbUpdate('lab_indents', { id }, patch)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    // requests not in Lab FMS yet carry the indent's unit / party / quality
    const carry: Record<string, any> = {}
    if (patch.unit !== undefined) carry.unit = patch.unit
    if (patch.party_name !== undefined) carry.party = patch.party_name
    if (patch.quality !== undefined) carry.quality = patch.quality
    if (Object.keys(carry).length) await sb('/lab_requests', { method: 'PATCH', params: { indent_id: `eq.${id}`, confirmed: 'not.is.true' }, body: JSON.stringify(carry), headers: { Prefer: 'return=minimal' } })
    const b0 = before?.[0] || {}
    const diff = Object.entries(patch).filter(([k, v]) => String(b0[k] ?? '') !== String(v ?? '')).map(([k, v]) => `${k}: ${String(b0[k] ?? '') || '-'} → ${String(v ?? '') || '-'}`)
    if (diff.length) await auditLog({ action: onlyClose ? (patch.closed ? 'close' : 'reopen') : 'update', entity_type: 'lab_indent', entity_id: String(id), new_value: diff.join(' · ').slice(0, 400) })
    return NextResponse.json({ ok: true })
  }

  // reopen a closed indent (more requests can be added again)
  if (action === 'reopen_indent') {
    if (!canEditRequests(g0.user)) return noEditRight()
    const { error } = await dbUpdate('lab_indents', { id }, { closed: false })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'reopen', entity_type: 'lab_indent', entity_id: String(id) })
    return NextResponse.json({ ok: true })
  }

  // delete an indent — admin only, and only while it has no request at all
  if (action === 'delete_indent') {
    if (!g0.user?.isAdmin) return NextResponse.json({ ok: false, error: 'Only an admin can delete an indent.' }, { status: 403 })
    const { data: kids } = await dbSelect<any>('lab_requests', { indent_id: `eq.${id}` }, 'id')
    if ((kids || []).length) return NextResponse.json({ ok: false, error: `${id} has ${(kids || []).length} request(s) — cancel them instead; an indent with requests is kept.` }, { status: 409 })
    const { data: b } = await dbSelect<any>('lab_indents', { id: `eq.${id}`, limit: '1' })
    const { error } = await dbDelete('lab_indents', { id })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'delete', entity_type: 'lab_indent', entity_id: String(id), old_value: JSON.stringify(b?.[0] || {}).slice(0, 600) })
    return NextResponse.json({ ok: true })
  }

  return null
}
