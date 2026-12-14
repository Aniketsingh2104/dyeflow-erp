/**
 * lib/lab/actions/requests.ts — Lab API POST actions: Requests: create, Sample Received / Parameters OK, PC remark, back to Requested, Lab FMS fields.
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
  // ── Requests ──────────────────────────────────────────────────────────────

  if (action === 'create_request') {
    const row = {
      indent_id:                payload.indentId || null,
      unit:                     payload.unit || null,
      party:                    payload.party || null,
      quality:                  payload.quality || null,
      light_source:             payload.lightSource || null,
      light_source_other:       payload.lightSourceOther || null,
      yarn_design:              payload.yarnDesign,
      shade_pantone:            payload.shadePantone,
      fastness_type:            payload.fastnessType,
      fastness_remark:          payload.fastnessRemark || null,
      other_remark:             payload.otherRemark || null,
      is_recheck:               payload.isRecheck || false,
      recheck_from_request_id:  payload.recheckFromRequestId || null,
      recheck_remark:           payload.recheckRemark || null,
      created_by:               me,
    } as Record<string, any>
    // A recheck keeps the old number: LR-0026 → LR-0026-R → LR-0026-RR …
    // (if that number is somehow taken, one more R is added)
    if (payload.isRecheck && payload.recheckFromRequestId) {
      // a recheck needs no Sample Received / Parameters OK — it goes straight to Lab FMS
      const nowR = new Date().toISOString()
      Object.assign(row, { confirmed: true, confirmed_at: nowR, confirmed_by: me })
      const from = String(payload.recheckFromRequestId)
      let rid = /-R+$/.test(from) ? from + 'R' : from + '-R'
      for (let i = 0; i < 10; i++) {
        const { data, error } = await dbInsert('lab_requests', { ...row, id: rid })
        if (!error) {
          await auditLog({ action: 'create_recheck', entity_type: 'lab_request', entity_id: rid, old_value: from, new_value: 'straight to Lab FMS', note: payload.recheckRemark || undefined })
          return NextResponse.json({ ok: true, data, id: rid })
        }
        if (!/duplicate|already exists/i.test(error)) return NextResponse.json({ ok: false, error }, { status: 500 })
        rid += 'R'
      }
      return NextResponse.json({ ok: false, error: 'Could not get a free recheck number.' }, { status: 500 })
    }
    const { data, error, id: newId } = await insertWithNextId('lab_requests', 'LR-', 4, row)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'create', entity_type: 'lab_request', entity_id: newId, new_value: `${row.party || ''} · ${row.shade_pantone || ''}`.slice(0, 200), note: row.indent_id || undefined })
    return NextResponse.json({ ok: true, data, id: newId })
  }

  // Many requests of one indent in one go (New Request grid on Lab Indent).
  // Unit / party / quality come from the indent itself. Not more lines than
  // the indent has LabDIP left; numbers are given in line order (LR-0276,
  // LR-0277 …) and all lines are saved together — or none.
  if (action === 'create_requests') {
    const lines: any[] = Array.isArray(payload.rows) ? payload.rows : []
    if (!lines.length) return NextResponse.json({ ok: false, error: 'No lines to save.' }, { status: 400 })
    if (lines.length > 200) return NextResponse.json({ ok: false, error: 'Too many lines at once (max 200).' }, { status: 400 })
    const { data: ind, error: e0 } = await dbSelect<any>('lab_indents', { id: `eq.${payload.indentId}`, limit: '1' })
    if (e0) return NextResponse.json({ ok: false, error: e0 }, { status: 500 })
    const indent = ind?.[0]
    if (!indent) return NextResponse.json({ ok: false, error: 'Indent not found.' }, { status: 404 })
    if (indent.closed) return NextResponse.json({ ok: false, error: `${indent.id} is closed.` }, { status: 400 })
    const txt = (v: any) => String(v ?? '').trim()
    const bad = lines.findIndex(l => !txt(l.shadePantone) || !txt(l.yarnDesign) || !txt(l.fastnessType) || !txt(l.lightSource) || (l.lightSource === 'Other' && !txt(l.lightSourceOther)))
    if (bad >= 0) return NextResponse.json({ ok: false, error: `Line ${bad + 1}: Shade, Yarn Design, Fastness and Light Source are required.` }, { status: 400 })
    const built = lines.map(l => ({
      indent_id: indent.id, unit: indent.unit || null, party: indent.party_name || null, quality: indent.quality || null,
      light_source: txt(l.lightSource), light_source_other: l.lightSource === 'Other' ? txt(l.lightSourceOther) : null,
      yarn_design: txt(l.yarnDesign), shade_pantone: txt(l.shadePantone), fastness_type: txt(l.fastnessType),
      fastness_remark: txt(l.fastnessRemark) || null, other_remark: txt(l.otherRemark) || null,
      is_recheck: false, created_by: me,
    }))
    for (let attempt = 0; attempt < 6; attempt++) {
      // same count as the Lab Indent page: every request made on this indent, except cancelled ones
      const [{ data: mine, error: e1 }, { data: all, error: e2 }] = await Promise.all([
        dbSelectAll<any>('lab_requests', { indent_id: `eq.${indent.id}`, cancelled: 'not.is.true' }, 'id'),   // a cancelled request frees its LabDIP
        dbSelectAll<any>('lab_requests', { id: 'like.LR-*' }, 'id'),
      ])
      if (e1 || e2) return NextResponse.json({ ok: false, error: e1 || e2 }, { status: 500 })
      const left = Math.max(0, (parseInt(indent.num_lab_dip) || 0) - (mine || []).length)
      if (built.length > left) return NextResponse.json({ ok: false, error: `${indent.id} has only ${left} LabDIP left — you sent ${built.length} lines.`, left }, { status: 400 })
      const max = Math.max(0, ...(all || []).map((x: any) => parseInt(String(x.id).slice(3).replace(/\D/g, ''), 10) || 0))
      const ids = built.map((_, i) => 'LR-' + String(max + 1 + i).padStart(4, '0'))
      const { error } = await sb<any[]>('/lab_requests', { method: 'POST', body: JSON.stringify(built.map((b, i) => ({ ...b, id: ids[i] }))), headers: { 'Prefer': 'return=minimal' } })
      if (!error) {
        await auditLog({ action: 'create', entity_type: 'lab_request', entity_id: ids.length === 1 ? ids[0] : `${ids[0]} – ${ids[ids.length - 1]}`,
          new_value: `${indent.party_name || ''} · ${built.map(b => b.shade_pantone).join(', ')}`.slice(0, 200), note: `${indent.id} · ${ids.length} request(s)` })
        return NextResponse.json({ ok: true, ids })
      }
      if (!/duplicate|already exists/i.test(error)) return NextResponse.json({ ok: false, error }, { status: 500 })
      await new Promise(r => setTimeout(r, 30 + Math.random() * 120))   // someone took a number — read again
    }
    return NextResponse.json({ ok: false, error: 'Could not get free numbers — please try again.' }, { status: 500 })
  }

  // Two independent confirmations — request only moves to FMS (confirmed=true)
  // once BOTH sample_received and parameters_ok are true.
  // One click or many (ids[]): one update for all rows, then one more that
  // confirms (moves to FMS) the rows that now have BOTH ticks.
  if (action === 'mark_sample_received' || action === 'mark_parameters_ok') {
    const ids: string[] = (Array.isArray(payload.ids) ? payload.ids : [id]).map(String).filter(Boolean)
    if (!ids.length) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    if (ids.length > 500) return NextResponse.json({ ok: false, error: 'Too many at once (max 500)' }, { status: 400 })
    const field = action === 'mark_sample_received' ? 'sample_received' : 'parameters_ok'
    const now = new Date().toISOString()
    const inList = `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`
    // only rows not ticked yet get the time (a second click keeps the first time)
    const { data: upd, error } = await sb<any[]>('/lab_requests', {
      method: 'PATCH', params: { id: inList, [field]: 'not.is.true', cancelled: 'not.is.true', select: 'id' },
      body: JSON.stringify({ [field]: true, [`${field}_at`]: now, [`${field}_by`]: me }),
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    // Then confirm (move to FMS) only where BOTH are ticked by now and no issue
    // is open — whichever of two clicks at the same moment lands last does it.
    const { moved, blocked } = await confirmReady(ids, now, me)
    if (moved.length) after(() => mailInFms(moved, me))
    const done = Array.isArray(upd) ? upd.map((u: any) => u.id) : []
    if (done.length) await auditLog({ action, entity_type: 'lab_request', entity_id: done.length === 1 ? done[0] : `${done.length} requests`,
      new_value: done.slice(0, 30).join(', '), note: moved.length ? `moved to Lab FMS: ${moved.join(', ')}` : undefined })
    return NextResponse.json({ ok: true, at: now, by: me, updated: Array.isArray(upd) ? upd.map((u: any) => u.id) : [],
      movedIds: moved, blockedIds: blocked, movedToFms: moved.length > 0 })
  }

  // (The old one-click "Confirm" of the Rechecked / PC Lab pages is gone: a
  // request reaches Lab FMS only through both ticks; a recheck goes there by itself.)
  if (action === 'confirm_request') {
    return NextResponse.json({ ok: false, error: 'Confirm is no longer used — tick Sample Received and Parameters OK on Lab Requested.' }, { status: 400 })
  }

  // PC page: a follow-up remark on an overdue request
  if (action === 'pc_remark') {
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const remark = String(payload.remark || '').trim().slice(0, 500)
    const { error } = await dbUpdate('lab_requests', { id }, { pc_remark: remark || null, pc_remark_by: remark ? me : null, pc_remark_at: remark ? new Date().toISOString() : null })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, by: me })
  }

  // Lab FMS "Delete": the request goes back to the Requested page — both
  // ticks are cleared (they are done again there) and its FMS progress is wiped.
  if (action === 'return_to_requested') {
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { data: rows } = await sb<any[]>('/lab_requests', {
      method: 'PATCH', params: { id: `eq.${id}`, confirmed: 'is.true', select: 'id,fms_data' },
      body: JSON.stringify({ confirmed: false, confirmed_at: null, sample_received: false, sample_received_at: null,
        parameters_ok: false, parameters_ok_at: null, fms_data: {} }),
    })
    if (!Array.isArray(rows) || !rows.length) return NextResponse.json({ ok: false, stale: true, error: 'This request is not in Lab FMS any more. Refresh the page.' }, { status: 409 })
    await auditLog({ action: 'return_to_requested', entity_type: 'lab_request', entity_id: id, note: 'removed from Lab FMS — back on Lab Requested' })
    return NextResponse.json({ ok: true })
  }

  // Set a few FMS fields of one request without touching the others (two
  // cells of the same row saved one after the other can't wipe each other).
  if (action === 'merge_fms') {
    if (!id || !payload.fmsPatch || typeof payload.fmsPatch !== 'object') return NextResponse.json({ ok: false, error: 'id and fmsPatch required' }, { status: 400 })
    const { data: rows, error: e1 } = await dbSelect<any>('lab_requests', { id: `eq.${id}`, limit: '1' }, 'id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: e1 }, { status: 500 })
    if (!rows?.[0]) return NextResponse.json({ ok: false, error: 'Request not found' }, { status: 404 })
    // who did it: <step>By next to each step that was set (cleared with the step)
    const STAMP: Record<string, string> = { chartNumber: 'chartNumberBy', deliveryDate: 'deliveryDateBy', fabricRequired: 'fabricRequiredBy',
      fabricReceivedAt: 'fabricReceivedBy', firstSubmissionAt: 'firstSubmissionBy', labApprovalAt: 'labApprovalBy', labDecision: 'labDecisionBy', recipe: 'recipeBy' }
    const patch: Record<string, any> = { ...payload.fmsPatch }
    // one Lab Number = one lab dip: not twice in this list, not on another request
    if (Array.isArray(patch.labNumbers)) {
      patch.labNumbers = patch.labNumbers.map((v: any) => String(v ?? '').trim()).filter(Boolean)
      const seen = new Map<string, string>()
      for (const no of patch.labNumbers) {
        const k = labNoKey(no)
        if (!k) return NextResponse.json({ ok: false, error: `"${no}" is not a Lab Number (it needs letters or digits).` }, { status: 400 })
        if (seen.has(k)) return NextResponse.json({ ok: false, error: `${no} is typed twice (same as ${seen.get(k)}).` }, { status: 400 })
        seen.set(k, no)
      }
      const { rows: used, error: eL } = await labNumberIndex()
      if (eL) return NextResponse.json({ ok: false, error: eL }, { status: 500 })
      const clash = used.find(u => u.id !== id && seen.has(u.key))
      if (clash) return NextResponse.json({ ok: false, duplicate: clash,
        error: `${seen.get(clash.key)} is already used on ${clash.id} (${[clash.unit, clash.party, clash.shade].filter(Boolean).join(' · ')}). One Lab Number can belong to only one request.` }, { status: 409 })
    }
    for (const [k, byKey] of Object.entries(STAMP)) if (k in patch) patch[byKey] = patch[k] ? me : null
    if ('labDecision' in patch) patch.labDecisionAt = patch.labDecision ? new Date().toISOString() : null
    if ('recipe' in patch) patch.recipeAt = new Date().toISOString()
    const merged = { ...(rows[0].fms_data || {}), ...patch }
    const { error } = await dbUpdate('lab_requests', { id }, { fms_data: merged })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const brief = Object.entries(payload.fmsPatch).map(([k, v]) => `${k}: ${v === null || v === '' ? '(cleared)' : typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v).slice(0, 60)}`).join(' · ')
    await auditLog({ action: 'lab_fms', entity_type: 'lab_request', entity_id: id, new_value: brief.slice(0, 300) })
    if (patch.labDecision && patch.labDecision !== rows[0].fms_data?.labDecision) after(() => mailDecision(String(id), me))
    return NextResponse.json({ ok: true, fms_data: merged })
  }

  return null
}
