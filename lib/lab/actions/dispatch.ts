/**
 * lib/lab/actions/dispatch.ts — Lab API POST actions: C1: lab dip parcels (send, received, undo, link).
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
  // ── Lab dip dispatch (C1) ───────────────────────────────────────────────
  // send_dispatch { ids[], mode, courier, docketNo, cards, remark }: one parcel
  // for requests of ONE person (Request Given By), 1st Submission done, no
  // decision yet, not in a parcel already. The person gets a mail with a
  // "received" link (when the Lab dip sent mail is ON); Lab can share it on WhatsApp.
  if (action === 'send_dispatch') {
    const ids: string[] = (Array.isArray(payload.ids) ? payload.ids : []).map(String).filter(Boolean)
    const mode = String(payload.mode || '').trim()
    if (!ids.length) return NextResponse.json({ ok: false, error: 'Tick the requests to send.' }, { status: 400 })
    if (!['Hand', 'Courier', 'Transport', 'Own staff'].includes(mode)) return NextResponse.json({ ok: false, error: 'Choose how they are sent.' }, { status: 400 })
    if (mode === 'Courier' && !String(payload.courier || '').trim()) return NextResponse.json({ ok: false, error: 'Type the courier name.' }, { status: 400 })
    const { data: rs, error: e1 } = await dbSelect<any>('lab_requests', { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})` }, 'id,indent_id,unit,party,cancelled,dispatch_id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: noDispatchTable(e1) }, { status: 500 })
    const found = rs || []
    const bad = ids.find(x => !found.some((r: any) => r.id === x))
    if (bad) return NextResponse.json({ ok: false, error: `${bad} not found.` }, { status: 404 })
    for (const r of found) {
      if (r.cancelled) return NextResponse.json({ ok: false, error: `${r.id} is cancelled.` }, { status: 400 })
      if (!r.fms_data?.firstSubmissionAt) return NextResponse.json({ ok: false, error: `${r.id}: 1st Submission is not done yet.` }, { status: 400 })
      if (r.fms_data?.labDecision) return NextResponse.json({ ok: false, error: `${r.id} is already ${r.fms_data.labDecision}.` }, { status: 400 })
      if (r.dispatch_id) return NextResponse.json({ ok: false, error: `${r.id} was already sent (${r.dispatch_id}).` }, { status: 409 })
    }
    const people = await peopleOfIndents(found.map((r: any) => r.indent_id))
    const keyOf = (r: any) => { const p = people.get(r.indent_id); return p?.memberId || `${(p?.name || '').toLowerCase()}|${(p?.branch || '').toLowerCase()}` }
    if (new Set(found.map(keyOf)).size > 1) return NextResponse.json({ ok: false, error: 'One parcel goes to one person — tick requests of the same "Request Given By" only.' }, { status: 400 })
    const p = people.get(found[0].indent_id)
    const units = [...new Set(found.map((r: any) => r.unit).filter(Boolean))]
    const now = new Date().toISOString()
    const expires = new Date(Date.now() + DISPATCH_LINK_DAYS * 86400_000).toISOString()
    const { error, id: did } = await insertWithNextId('lab_dispatches', 'LD-', 4, {
      sent_at: now, mode, courier: String(payload.courier || '').trim() || null, docket_no: String(payload.docketNo || '').trim() || null,
      cards: parseInt(payload.cards) > 0 ? parseInt(payload.cards) : null, remark: String(payload.remark || '').trim() || null,
      sent_to_name: p?.name || null, sent_to_member_id: p?.memberId || null, sent_to_email: p?.email || null, sent_to_mobile: p?.mobile || null,
      branch: p?.branch || null, unit: units.join(', ') || null, sent_by: me, token_expires_at: expires,
    })
    if (error) return NextResponse.json({ ok: false, error: noDispatchTable(error) }, { status: 500 })
    const token = linkToken('dispatch', did, expires)
    await dbUpdate('lab_dispatches', { id: did }, { token_hash: hashToken(token) })
    // only requests not in a parcel yet (two people sending at the same moment)
    const { data: upd, error: e2 } = await sb<any[]>('/lab_requests', { method: 'PATCH',
      params: { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`, dispatch_id: 'is.null', select: 'id' }, body: JSON.stringify({ dispatch_id: did }) })
    if (e2) return NextResponse.json({ ok: false, error: noDispatchTable(e2) }, { status: 500 })
    const put = Array.isArray(upd) ? upd.map((u: any) => u.id) : []
    if (!put.length) { await dbDelete('lab_dispatches', { id: did }); return NextResponse.json({ ok: false, error: 'These requests were just sent by someone else — refresh the page.' }, { status: 409 }) }
    await auditLog({ action: 'lab_dispatch', entity_type: 'lab_dispatch', entity_id: did, new_value: `${put.join(', ')} → ${p?.name || '?'} · ${mode}${payload.docketNo ? ' ' + payload.docketNo : ''}`.slice(0, 300) })
    const link = `${appUrl(req)}/lab-receive/${token}`
    const { data: dd } = await dbSelect<any>('lab_dispatches', { id: `eq.${did}`, limit: '1' })
    if (dd?.[0]) after(() => mailDispatch(dd[0], link, me))
    return NextResponse.json({ ok: true, id: did, ids: put, link, person: p || null, at: now, by: me })
  }

  // mark_received { dispatchId }: Lab (e.g. told on the phone) or the unit's own login
  if (action === 'mark_received') {
    const did = String(payload.dispatchId || '')
    const { data: dd, error: e1 } = await dbSelect<any>('lab_dispatches', { id: `eq.${did}`, limit: '1' })
    if (e1) return NextResponse.json({ ok: false, error: noDispatchTable(e1) }, { status: 500 })
    const d = dd?.[0]
    if (!d) return NextResponse.json({ ok: false, error: 'Parcel not found.' }, { status: 404 })
    if (d.received_at) return NextResponse.json({ ok: true, already: true, at: d.received_at, by: d.received_by })
    const now = new Date().toISOString()
    const { error } = await dbUpdate('lab_dispatches', { id: did }, { received_at: now, received_by: me, received_via: 'erp' })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'lab_dispatch_received', entity_type: 'lab_dispatch', entity_id: did, new_value: `by ${me || '?'} (ERP)` })
    return NextResponse.json({ ok: true, at: now, by: me })
  }

  // cancel_dispatch { dispatchId }: a parcel entered by mistake — its requests
  // go back to "not sent". Not once any of them is approved / rejected.
  if (action === 'cancel_dispatch') {
    const did = String(payload.dispatchId || '')
    const { data: rs, error: e1 } = await dbSelect<any>('lab_requests', { dispatch_id: `eq.${did}` }, 'id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: noDispatchTable(e1) }, { status: 500 })
    const decided = (rs || []).find((r: any) => r.fms_data?.labDecision)
    if (decided) return NextResponse.json({ ok: false, error: `${decided.id} is already ${decided.fms_data.labDecision} — this parcel can't be undone.` }, { status: 409 })
    const { error } = await sb('/lab_requests', { method: 'PATCH', params: { dispatch_id: `eq.${did}` }, body: JSON.stringify({ dispatch_id: null }), headers: { Prefer: 'return=minimal' } })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await dbDelete('lab_dispatches', { id: did })
    await auditLog({ action: 'lab_dispatch_cancel', entity_type: 'lab_dispatch', entity_id: did, old_value: (rs || []).map((r: any) => r.id).join(', ') })
    return NextResponse.json({ ok: true })
  }

  // unsend_request { id }: one request sent by a wrong click — it goes back to
  // "not sent". The parcel keeps its other requests; an empty parcel is removed
  // (its "Received" link stops working). Not once the request is approved / rejected.
  if (action === 'unsend_request') {
    const { data: rs, error: e1 } = await dbSelect<any>('lab_requests', { id: `eq.${String(id || '')}`, limit: '1' }, 'id,dispatch_id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: noDispatchTable(e1) }, { status: 500 })
    const r = rs?.[0]
    if (!r) return NextResponse.json({ ok: false, error: 'Request not found.' }, { status: 404 })
    if (!r.dispatch_id) return NextResponse.json({ ok: true, already: true })
    if (r.fms_data?.labDecision) return NextResponse.json({ ok: false, error: `${r.id} is already ${r.fms_data.labDecision} — it can't be unsent.` }, { status: 409 })
    const did = r.dispatch_id
    const { error } = await sb('/lab_requests', { method: 'PATCH', params: { id: `eq.${r.id}`, dispatch_id: `eq.${did}` }, body: JSON.stringify({ dispatch_id: null }), headers: { Prefer: 'return=minimal' } })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const { data: left } = await dbSelect<any>('lab_requests', { dispatch_id: `eq.${did}` }, 'id')
    if (!(left || []).length) await dbDelete('lab_dispatches', { id: did })
    await auditLog({ action: 'lab_unsend', entity_type: 'lab_request', entity_id: r.id, old_value: did, note: (left || []).length ? `parcel ${did} kept for ${(left || []).map((x: any) => x.id).join(', ')}` : `parcel ${did} removed (empty)` })
    return NextResponse.json({ ok: true, parcelRemoved: !(left || []).length })
  }

  // ── Dispatch to Party (section 36) ──────────────────────────────────────
  // party_dispatch { id, alsoIds[], date (YYYY-MM-DD, today … 7 days back), mode, courier,
  //   docketNo, cards, contact, remark, slipImage }: the unit (or Lab for it) sends the
  //   lab dip(s) on to the party — requests of ONE party, 1st Submission done, no decision,
  //   not dispatched yet. A lab dip not yet marked Received is marked Received now.
  if (action === 'party_dispatch') {
    const ids: string[] = [...new Set([String(id || ''), ...(Array.isArray(payload.alsoIds) ? payload.alsoIds : []).map(String)].filter(Boolean))]
    const mode = String(payload.mode || '')
    if (!ids.length) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    if (!PARTY_MODES.includes(mode)) return NextResponse.json({ ok: false, error: 'Choose how it is sent.' }, { status: 400 })
    if ((mode === 'Courier' || mode === 'Transport') && !String(payload.courier || '').trim()) return NextResponse.json({ ok: false, error: `Type the ${mode.toLowerCase()} name.` }, { status: 400 })
    const todayIST = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date || '')) ? String(payload.date) : todayIST
    if (day > todayIST) return NextResponse.json({ ok: false, error: 'The dispatch date can\'t be in the future.' }, { status: 400 })
    if (Date.parse(todayIST) - Date.parse(day) > 7 * 86400000) return NextResponse.json({ ok: false, error: 'The dispatch date can be at most 7 days back.' }, { status: 400 })
    const at = day === todayIST ? new Date().toISOString() : new Date(Date.parse(day + 'T12:00:00+05:30')).toISOString()
    const slip = String(payload.slipImage || '')
    if (slip && !/^party\/[0-9a-f-]{36}\.(webp|jpg|png)$/.test(slip)) return NextResponse.json({ ok: false, error: 'Bad slip photo.' }, { status: 400 })
    const { data: rs, error: e1 } = await dbSelect<any>('lab_requests', { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})` }, 'id,indent_id,unit,party,cancelled,dispatch_id,party_dispatch_id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: noPartyTable(e1) }, { status: 500 })
    const found = rs || []
    const miss = ids.find(x => !found.some((r: any) => r.id === x))
    if (miss) return NextResponse.json({ ok: false, error: `${miss} not found.` }, { status: 404 })
    for (const r of found) {
      if (r.cancelled) return NextResponse.json({ ok: false, error: `${r.id} is cancelled.` }, { status: 400 })
      if (!r.fms_data?.firstSubmissionAt) return NextResponse.json({ ok: false, error: `${r.id}: the lab dip is not made yet (1st Submission).` }, { status: 400 })
      if (r.fms_data?.labDecision) return NextResponse.json({ ok: false, error: `${r.id} is already ${r.fms_data.labDecision}.` }, { status: 400 })
      if (r.party_dispatch_id) return NextResponse.json({ ok: false, error: `${r.id} was already dispatched to the party (${r.party_dispatch_id}).` }, { status: 409 })
    }
    if (new Set(found.map((r: any) => partyKey(r.party))).size > 1) return NextResponse.json({ ok: false, error: 'One parcel goes to one party — the requests are for different parties.' }, { status: 400 })
    const people = await peopleOfIndents(found.map((r: any) => r.indent_id))
    const p0 = people.get(found[0].indent_id)
    const text = (v: any, n = 200) => String(v ?? '').trim().slice(0, n) || null
    const { error, id: pid } = await insertWithNextId('lab_party_dispatches', 'PD-', 4, {
      dispatched_at: at, mode, courier: text(payload.courier, 120), docket_no: text(payload.docketNo, 80),
      cards: parseInt(payload.cards) > 0 ? parseInt(payload.cards) : null, party: found[0].party || null,
      contact_person: text(payload.contact, 120), remark: text(payload.remark, 500), slip_image: slip || null,
      unit: [...new Set(found.map((r: any) => r.unit).filter(Boolean))].join(', ') || null, branch: p0?.branch || null, created_by: me,
    })
    if (error) return NextResponse.json({ ok: false, error: noPartyTable(error) }, { status: 500 })
    const { data: upd, error: e2 } = await sb<any[]>('/lab_requests', { method: 'PATCH',
      params: { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`, party_dispatch_id: 'is.null', select: 'id,dispatch_id' }, body: JSON.stringify({ party_dispatch_id: pid }) })
    if (e2) return NextResponse.json({ ok: false, error: noPartyTable(e2) }, { status: 500 })
    const put = Array.isArray(upd) ? upd : []
    if (!put.length) { await dbDelete('lab_party_dispatches', { id: pid }); return NextResponse.json({ ok: false, error: 'These lab dips were just dispatched by someone else — refresh the page.' }, { status: 409 }) }
    // they clearly have it: a lab dip not yet confirmed Received is marked Received now
    const dids = [...new Set(put.map((r: any) => r.dispatch_id).filter(Boolean))] as string[]
    if (dids.length) await sb('/lab_dispatches', { method: 'PATCH', params: { id: `in.(${dids.map(x => `"${x}"`).join(',')})`, received_at: 'is.null' },
      body: JSON.stringify({ received_at: at, received_by: me, received_via: 'erp' }), headers: { Prefer: 'return=minimal' } })
    await auditLog({ action: 'lab_party_dispatch', entity_type: 'lab_party_dispatch', entity_id: pid,
      new_value: `${put.map((r: any) => r.id).join(', ')} → ${found[0].party || '?'} · ${mode}${payload.courier ? ' ' + payload.courier : ''}${payload.docketNo ? ' ' + payload.docketNo : ''}`.slice(0, 300) })
    return NextResponse.json({ ok: true, id: pid, ids: put.map((r: any) => r.id), at, by: me })
  }

  // undo_party_dispatch { id }: a wrong entry — this request only goes back to
  // "not dispatched"; an empty parcel is removed. Not once approved / rejected.
  if (action === 'undo_party_dispatch') {
    const { data: rs, error: e1 } = await dbSelect<any>('lab_requests', { id: `eq.${String(id || '')}`, limit: '1' }, 'id,party_dispatch_id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: noPartyTable(e1) }, { status: 500 })
    const r = rs?.[0]
    if (!r) return NextResponse.json({ ok: false, error: 'Request not found.' }, { status: 404 })
    if (!r.party_dispatch_id) return NextResponse.json({ ok: true, already: true })
    if (r.fms_data?.labDecision) return NextResponse.json({ ok: false, error: `${r.id} is already ${r.fms_data.labDecision} — the dispatch can't be undone.` }, { status: 409 })
    const pid = r.party_dispatch_id
    const { error } = await sb('/lab_requests', { method: 'PATCH', params: { id: `eq.${r.id}`, party_dispatch_id: `eq.${pid}` }, body: JSON.stringify({ party_dispatch_id: null }), headers: { Prefer: 'return=minimal' } })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const { data: left } = await dbSelect<any>('lab_requests', { party_dispatch_id: `eq.${pid}` }, 'id')
    if (!(left || []).length) await dbDelete('lab_party_dispatches', { id: pid })
    await auditLog({ action: 'lab_party_dispatch_undo', entity_type: 'lab_request', entity_id: r.id, old_value: pid,
      note: (left || []).length ? `parcel ${pid} kept for ${(left || []).map((x: any) => x.id).join(', ')}` : `parcel ${pid} removed (empty)` })
    return NextResponse.json({ ok: true })
  }

  // the "received" link again (to share on WhatsApp) — the same link as in the mail
  if (action === 'dispatch_link') {
    const did = String(payload.dispatchId || '')
    const { data: dd } = await dbSelect<any>('lab_dispatches', { id: `eq.${did}`, limit: '1' })
    const d = dd?.[0]
    if (!d) return NextResponse.json({ ok: false, error: 'Parcel not found.' }, { status: 404 })
    let token = currentToken('dispatch', d.id, d.token_expires_at, d.token_hash)
    if (!token) {
      const expires = new Date(Date.now() + DISPATCH_LINK_DAYS * 86400_000).toISOString()
      token = linkToken('dispatch', d.id, expires)
      await dbUpdate('lab_dispatches', { id: d.id }, { token_hash: hashToken(token), token_expires_at: expires })
    }
    return NextResponse.json({ ok: true, link: `${appUrl(req)}/lab-receive/${token}`, person: { name: d.sent_to_name, mobile: d.sent_to_mobile, email: d.sent_to_email } })
  }

  return null
}
