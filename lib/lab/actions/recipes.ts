/**
 * lib/lab/actions/recipes.ts — Lab API POST actions: Manual recipes by Lab No. and Lab settings.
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
  // ── Settings ─────────────────────────────────────────────────────

  // ── Manual recipes by Lab No. ────────────────────────────────────────────
  // save_recipe: new, or replace when the Lab No. already has one (the page
  // asks "replace it?" and sends replace: true). delete_recipe: admin only.
  if (action === 'save_recipe') {
    const labNo = String(payload.labNo ?? '').replace(/\s+/g, ' ').trim().toUpperCase()
    if (!labNo) return NextResponse.json({ ok: false, error: 'Lab No. is required.' }, { status: 400 })
    if (labNo.length > 40) return NextResponse.json({ ok: false, error: 'Lab No. can be at most 40 characters.' }, { status: 400 })
    const recipe = (Array.isArray(payload.recipe) ? payload.recipe : [])
      .map((r: any) => ({ name: String(r?.name ?? '').trim().slice(0, 120), qty: String(r?.qty ?? '').trim().slice(0, 40), ...(r?.unit === '%' || r?.unit === 'g/L' ? { unit: r.unit } : {}) }))
      .filter((r: any) => r.name)
    if (!recipe.length) return NextResponse.json({ ok: false, error: 'Add at least one colour / chemical.' }, { status: 400 })
    const text = (v: any, n = 120) => { const t = String(v ?? '').trim(); return t ? t.slice(0, n) : null }
    const who = await currentUsername()
    // the same number written differently ("L1850" vs "L-1850") counts as the same recipe
    const { data: allRec } = await dbSelectAll<any>('lab_recipes', {}, 'id,lab_no,recipe')
    const existing = (allRec || []).find((r: any) => labNoKey(r.lab_no) === labNoKey(labNo))
    if (existing && id && existing.id !== id) {
      return NextResponse.json({ ok: false, error: `${existing.lab_no} already has its own recipe — edit that one instead.` }, { status: 409 })
    }
    if (existing && !id && !payload.replace) {
      return NextResponse.json({ ok: false, exists: true, error: `${existing.lab_no} already has a recipe${existing.lab_no !== labNo ? ` (same number as ${labNo})` : ''}.` }, { status: 409 })
    }
    const row = { lab_no: labNo, party: text(payload.party), shade: text(payload.shade), article: text(payload.article),
      remarks: text(payload.remarks, 500), recipe, updated_by: who, updated_at: new Date().toISOString(),
      // own liquor ratio for costing (section 34) — only sent when set, so saving works before that update too
      ...(parseFloat(payload.liquorRatio) > 0 ? { liquor_ratio: parseFloat(payload.liquorRatio) } : {}) } as Record<string, any>
    const target = existing?.id || id
    if (target) {
      const { error } = await dbUpdate('lab_recipes', { id: target }, row)
      if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
      await auditLog({ action: 'recipe_update', entity_type: 'lab_recipe', entity_id: target,
        old_value: existing ? JSON.stringify(existing.recipe).slice(0, 400) : undefined,
        new_value: `${labNo}: ${recipe.map((r: any) => `${r.name} ${r.qty}`.trim()).join(', ')}`.slice(0, 400) })
      return NextResponse.json({ ok: true, id: target })
    }
    const { data, error } = await dbInsert('lab_recipes', { ...row, created_by: who })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'recipe_create', entity_type: 'lab_recipe', entity_id: (data as any)?.id,
      new_value: `${labNo}: ${recipe.map((r: any) => `${r.name} ${r.qty}`.trim()).join(', ')}`.slice(0, 400) })
    return NextResponse.json({ ok: true, id: (data as any)?.id })
  }

  if (action === 'delete_recipe') {
    const d = await requireAdmin(req); if (d) return d
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { data: ex } = await dbSelect('lab_recipes', { id: `eq.${id}`, limit: '1' }, 'lab_no,recipe')
    const { error } = await dbDelete('lab_recipes', { id })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'recipe_delete', entity_type: 'lab_recipe', entity_id: id,
      old_value: ex?.[0] ? `${ex[0].lab_no}: ${JSON.stringify(ex[0].recipe).slice(0, 300)}` : undefined })
    return NextResponse.json({ ok: true })
  }

  if (action === 'update_setting') {
    if (!payload.key) return NextResponse.json({ ok: false, error: 'key required' }, { status: 400 })
    const { error } = await sb('/lab_settings?on_conflict=key', {
      method: 'POST',
      body: JSON.stringify({ key: payload.key, value: payload.value, updated_at: new Date().toISOString() }),
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  return null
}
