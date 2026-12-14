/**
 * lib/lab/actions/edit.ts — Lab API POST actions: A4: edit / cancel / undo / delete before Lab FMS.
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
  // ── A4: edit / cancel / undo before Lab FMS ─────────────────────────────
  const loadReq = async (rid: string) => { const { data } = await dbSelect<any>('lab_requests', { id: `eq.${rid}`, limit: '1' }); return data?.[0] || null }
  const beforeFms = (r: any) => !r ? 'Request not found.' : r.cancelled ? `${r.id} is cancelled.` : r.confirmed ? `${r.id} is already in Lab FMS — it can't be changed any more.` : ''

  if (action === 'edit_request') {
    if (!canEditRequests(g0.user)) return noEditRight()
    const r = await loadReq(String(id))
    const why = beforeFms(r); if (why) return NextResponse.json({ ok: false, error: why }, { status: 409 })
    const map: Record<string, string> = { yarnDesign: 'yarn_design', shadePantone: 'shade_pantone', fastnessType: 'fastness_type', fastnessRemark: 'fastness_remark',
      lightSource: 'light_source', lightSourceOther: 'light_source_other', otherRemark: 'other_remark' }
    const patch: Record<string, any> = {}
    for (const [k, col] of Object.entries(map)) if (payload[k] !== undefined) patch[col] = String(payload[k] ?? '').trim() || null
    if (patch.light_source && patch.light_source !== 'Other') patch.light_source_other = null
    for (const col of ['yarn_design', 'shade_pantone', 'fastness_type', 'light_source']) if (col in patch && !patch[col]) return NextResponse.json({ ok: false, error: 'Yarn Design, Shade, Fastness and Light Source can\'t be empty.' }, { status: 400 })
    if (patch.light_source === 'Other' && !(patch.light_source_other ?? r.light_source_other)) return NextResponse.json({ ok: false, error: 'Type the Other Light Source.' }, { status: 400 })
    const diff = Object.entries(patch).filter(([k, v]) => String(r[k] ?? '') !== String(v ?? '')).map(([k, v]) => `${k}: ${String(r[k] ?? '') || '-'} → ${String(v ?? '') || '-'}`)
    if (!diff.length) return NextResponse.json({ ok: true, unchanged: true, data: r })
    const { error } = await sb<any[]>('/lab_requests', { method: 'PATCH', params: { id: `eq.${r.id}`, confirmed: 'not.is.true', select: '*' }, body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }) })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'edit', entity_type: 'lab_request', entity_id: r.id, new_value: diff.join(' · ').slice(0, 400) })
    return NextResponse.json({ ok: true, data: { ...r, ...patch } })
  }

  if (action === 'cancel_request') {
    if (!canEditRequests(g0.user)) return noEditRight()
    const r = await loadReq(String(id))
    const why = beforeFms(r); if (why) return NextResponse.json({ ok: false, error: why }, { status: 409 })
    const reason = String(payload.reason || '')
    const note = String(payload.note || '').trim().slice(0, 500)
    if (!CANCEL_REASONS.includes(reason)) return NextResponse.json({ ok: false, error: 'Choose why it is cancelled.' }, { status: 400 })
    if (reason === 'Other' && !note) return NextResponse.json({ ok: false, error: 'Write why (reason "Other").' }, { status: 400 })
    const now = new Date().toISOString()
    const { data: upd, error } = await sb<any[]>('/lab_requests', { method: 'PATCH', params: { id: `eq.${r.id}`, confirmed: 'not.is.true', cancelled: 'not.is.true', select: 'id' },
      body: JSON.stringify({ cancelled: true, cancelled_at: now, cancelled_by: me, cancel_reason: reason, cancel_note: note || null, cancel_seen_at: null, cancel_seen_by: null }) })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    if (!Array.isArray(upd) || !upd.length) return NextResponse.json({ ok: false, error: `${r.id} just moved to Lab FMS or was cancelled by someone else — refresh.` }, { status: 409 })
    // its open issues are closed with it
    await sb('/lab_issues', { method: 'PATCH', params: { request_id: `eq.${r.id}`, solved: 'not.is.true' }, body: JSON.stringify({ solved: true, solved_at: now, solved_by: me, status: 'solved' }), headers: { Prefer: 'return=minimal' } })
    await auditLog({ action: 'cancel', entity_type: 'lab_request', entity_id: r.id, new_value: reason, note: note || undefined })
    return NextResponse.json({ ok: true, at: now, by: me })
  }

  // Lab has seen the cancelled request(s) — the red row leaves Lab Requested
  if (action === 'cancel_seen') {
    if (sc) return NextResponse.json({ ok: false, error: 'Only Lab can do this.' }, { status: 403 })
    const ids: string[] = (Array.isArray(payload.ids) ? payload.ids : [id]).map(String).filter(Boolean)
    if (!ids.length) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { error } = await sb('/lab_requests', { method: 'PATCH', params: { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`, cancelled: 'is.true', cancel_seen_at: 'is.null' },
      body: JSON.stringify({ cancel_seen_at: new Date().toISOString(), cancel_seen_by: me }), headers: { Prefer: 'return=minimal' } })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // untick Sample Received / Parameters OK (a mis-click) — before Lab FMS only
  if (action === 'undo_tick') {
    if (!canEditRequests(g0.user)) return noEditRight()
    const field = payload.field === 'sample_received' ? 'sample_received' : payload.field === 'parameters_ok' ? 'parameters_ok' : ''
    if (!field) return NextResponse.json({ ok: false, error: 'Which tick?' }, { status: 400 })
    const r = await loadReq(String(id))
    const why = beforeFms(r); if (why) return NextResponse.json({ ok: false, error: why }, { status: 409 })
    const { data: upd, error } = await sb<any[]>('/lab_requests', { method: 'PATCH', params: { id: `eq.${r.id}`, confirmed: 'not.is.true', select: 'id' },
      body: JSON.stringify({ [field]: false, [`${field}_at`]: null, [`${field}_by`]: null }) })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    if (!Array.isArray(upd) || !upd.length) return NextResponse.json({ ok: false, error: `${r.id} just moved to Lab FMS — use Delete on Lab FMS instead.` }, { status: 409 })
    await auditLog({ action: 'undo_tick', entity_type: 'lab_request', entity_id: r.id, field, old_value: `${r[`${field}_at`] || ''} ${r[`${field}_by`] || ''}`.trim() })
    return NextResponse.json({ ok: true })
  }

  // delete a request — admin only, and only one that never reached Lab FMS
  if (action === 'delete_request') {
    if (!g0.user?.isAdmin) return NextResponse.json({ ok: false, error: 'Only an admin can delete a request.' }, { status: 403 })
    const r = await loadReq(String(id))
    if (!r) return NextResponse.json({ ok: false, error: 'Request not found.' }, { status: 404 })
    if (r.confirmed || r.fms_data?.firstSubmissionAt || r.fms_data?.labDecision) return NextResponse.json({ ok: false, error: `${r.id} reached Lab FMS — it is kept; cancel it instead.` }, { status: 409 })
    const { data: kids } = await dbSelect<any>('lab_requests', { recheck_from_request_id: `eq.${r.id}` }, 'id')
    if ((kids || []).length) return NextResponse.json({ ok: false, error: `${r.id} has recheck ${kids![0].id} — it is kept.` }, { status: 409 })
    const { error } = await dbDelete('lab_requests', { id: r.id })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'delete', entity_type: 'lab_request', entity_id: r.id, old_value: JSON.stringify({ ...r, fms_data: undefined }).slice(0, 800) })
    return NextResponse.json({ ok: true })
  }

  // undo an Approve / Reject — admin only, written in the request's history
  if (action === 'undo_decision') {
    if (!g0.user?.isAdmin) return NextResponse.json({ ok: false, error: 'Only an admin can undo an approval / rejection.' }, { status: 403 })
    const r = await loadReq(String(id))
    if (!r) return NextResponse.json({ ok: false, error: 'Request not found.' }, { status: 404 })
    const fd = r.fms_data || {}
    if (!fd.labDecision) return NextResponse.json({ ok: false, error: `${r.id} has no approval / rejection.` }, { status: 400 })
    if (fd.redevelopRequestId) {
      const kid = await loadReq(String(fd.redevelopRequestId))
      if (kid && !kid.cancelled) return NextResponse.json({ ok: false, error: `Rejected with recheck ${kid.id} — cancel or finish that recheck first.` }, { status: 409 })
    }
    const next = { ...fd }
    for (const k of ['labDecision', 'labDecisionAt', 'labDecisionBy', 'approvedLabNumber', 'rejectionAction', 'redevelopRequestId', 'labApprovalAt', 'labApprovalBy']) delete next[k]
    const { error } = await dbUpdate('lab_requests', { id: r.id }, { fms_data: next })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'undo_decision', entity_type: 'lab_request', entity_id: r.id,
      old_value: `${fd.labDecision}${fd.approvedLabNumber ? ' ' + fd.approvedLabNumber : ''}${fd.rejectionAction ? ' (' + fd.rejectionAction + ')' : ''} · ${fd.labDecisionBy || ''}`, note: String(payload.note || '').slice(0, 300) || undefined })
    return NextResponse.json({ ok: true, fms_data: next })
  }

  return null
}
