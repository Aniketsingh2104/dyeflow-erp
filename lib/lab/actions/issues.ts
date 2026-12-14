/**
 * lib/lab/actions/issues.ts — Lab API POST actions: Issues (and the old update_request guard).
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
  if (action === 'update_request') {
    const patch: Record<string, any> = {}
    // (fms data is changed only through merge_fms — one field at a time — so
    //  two users on the same request can't wipe each other's entries)
    if (payload.fmsData   !== undefined) return NextResponse.json({ ok: false, error: 'This page is out of date — refresh it (Ctrl+F5) and try again.' }, { status: 409 })
    if (payload.confirmed !== undefined) patch.confirmed   = payload.confirmed
    const { error } = await dbUpdate('lab_requests', { id }, patch)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // ── Issues ────────────────────────────────────────────────────────────────

  if (action === 'create_issue') {
    if (!payload.requestId || !String(payload.description || '').trim()) {
      return NextResponse.json({ ok: false, error: 'requestId and description required' }, { status: 400 })
    }
    const { data, error, id: newId } = await insertWithNextId('lab_issues', 'ISSUE-', 4, {
      request_id:  payload.requestId,
      description: payload.description,
      priority:    payload.priority || 'Medium',
      solved:      false,
      status:      'open',
      raised_by:   g0.user?.username || null,
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    // the private reply link is made now, so the mail (and a later WhatsApp share) carry the same one
    const expires = new Date(Date.now() + REPLY_LINK_DAYS * 86400_000).toISOString()
    const token = linkToken('issue', newId, expires)
    const ctx = await issueContext({ request_id: payload.requestId }).catch(() => ({ person: null as any }))
    const { error: eT } = await dbUpdate('lab_issues', { id: newId }, { reply_token_hash: hashToken(token), reply_expires_at: expires, reply_to_name: ctx.person?.name || null })
    if (!eT) {
      const link = `${appUrl(req)}/lab-reply/${token}`
      after(() => mailIssue({ id: newId, request_id: payload.requestId, description: payload.description }, link, me))
    }
    return NextResponse.json({ ok: true, data, id: newId })
  }

  if (action === 'toggle_issue') {
    const { data: existing } = await dbSelect('lab_issues', { id: `eq.${id}` })
    const issue = existing?.[0]
    if (!issue) return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 })
    // only Lab marks an issue solved (unit staff can only reply)
    const who = await userKind(g0.user!.id)
    if (who.kind !== 'lab') return NextResponse.json({ ok: false, error: 'Only Lab can mark an issue solved — reply in the thread instead.' }, { status: 403 })
    // the page sends the value it wants (a double click no longer flips it back)
    const solved = typeof payload.solved === 'boolean' ? payload.solved : !issue.solved
    if (solved === !!issue.solved) return NextResponse.json({ ok: true })
    const now = new Date().toISOString()
    const { error } = await dbUpdate('lab_issues', { id }, {
      solved,
      solved_at: solved ? now : null,
      status: solved ? 'solved' : 'open',
      solved_by: solved ? who.username : null,
      // (the reply link then only shows "already solved" — lib/labIssues issueByToken)
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    // last open issue solved and both ticks done → the request moves to FMS now
    const { moved } = solved && issue.request_id ? await confirmReady([issue.request_id], now, me) : { moved: [] as string[] }
    if (moved.length) after(() => mailInFms(moved, me))
    return NextResponse.json({ ok: true, movedToFms: moved.length > 0, movedIds: moved })
  }

  // a message in an issue thread (Lab or unit staff, from the ERP)
  if (action === 'post_message') {
    const { data: rows } = await dbSelect<any>('lab_issues', { id: `eq.${payload.issueId}`, limit: '1' })
    const issue = rows?.[0]
    if (!issue) return NextResponse.json({ ok: false, error: 'Issue not found' }, { status: 404 })
    const who = await userKind(g0.user!.id)
    const r = await addMessage(issue, { author: who.username, kind: who.kind, via: 'erp', body: payload.body, images: payload.images || [] })
    if (r.error) return NextResponse.json({ ok: false, error: r.error }, { status: 400 })
    return NextResponse.json({ ok: true, data: r.data })
  }

  // a private reply link for the branch person (sent on WhatsApp by Lab).
  // A new link replaces the old one.
  if (action === 'reply_link') {
    const { data: rows, error: e1 } = await dbSelect<any>('lab_issues', { id: `eq.${payload.issueId}`, limit: '1' })
    if (e1) return NextResponse.json({ ok: false, error: noIssueTable(e1) }, { status: 500 })
    const issue = rows?.[0]
    if (!issue) return NextResponse.json({ ok: false, error: 'Issue not found' }, { status: 404 })
    if (issue.solved) return NextResponse.json({ ok: false, error: 'This issue is already solved.' }, { status: 409 })
    const ctx = await issueContext(issue)
    // the link already sent (mail / an earlier share) stays valid: the same one is given again
    const same = currentToken('issue', issue.id, issue.reply_expires_at, issue.reply_token_hash)
    const expires = same ? new Date(issue.reply_expires_at).toISOString() : new Date(Date.now() + REPLY_LINK_DAYS * 86400_000).toISOString()
    const token = same || linkToken('issue', issue.id, expires)
    if (!same) {
      const { error } = await dbUpdate('lab_issues', { id: issue.id }, { reply_token_hash: hashToken(token), reply_expires_at: expires, reply_to_name: ctx.person?.name || null })
      if (error) return NextResponse.json({ ok: false, error: noIssueTable(error) }, { status: 500 })
    }
    await auditLog({ action: 'issue_reply_link', entity_type: 'lab_issue', entity_id: issue.id, new_value: ctx.person?.name || '' })
    return NextResponse.json({ ok: true, token, expires, person: ctx.person, request: ctx.request })
  }

  return null
}
