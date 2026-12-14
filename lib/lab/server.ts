/**
 * lib/lab/server.ts — shared server helpers of the Lab API (app/api/lab):
 * Data access, parcels, working days, Lab Numbers, moving to Lab FMS, next ids.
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

// Lab Indent: "Request Given By" must be a person from Branch & Unit Master —
// the branch comes from that person; a party typed differently from Customer
// Master ("shree balaji tex") is saved with the Master spelling.
export async function indentPeopleAndParty(payload: any): Promise<{ error?: string; patch: Record<string, any> }> {
  const patch: Record<string, any> = {}
  if (payload.requestGivenById !== undefined) {
    const { data, error } = await dbSelect<any>('lab_branch_members',
      { id: `eq.${payload.requestGivenById}`, limit: '1' }, 'id,name,is_active,lab_branches(name)')
    if (error) return { error: noLabMasterTable(error), patch }
    const m = data?.[0]
    if (!m) return { error: 'Pick "Request Given By" from the list (Branch & Unit Master).', patch }
    patch.request_given_by_id = m.id
    patch.request_given_by = m.name
    patch.branch = m.lab_branches?.name || null
  }
  if (payload.partyName !== undefined) {
    const name = cleanName(payload.partyName)
    if (!name) return { error: 'Party Name is required.', patch }
    const { data: cust } = await dbSelectAll<any>('customers', { is_active: 'eq.true' }, 'name')
    const hit = (cust || []).find((c: any) => partyKey(c.name) === partyKey(name))
    patch.party_name = hit ? hit.name : name
  }
  return { patch }
}

// ── Data access (lib/scope.ts): a restricted login sees only the indents of
// its units / parties / branches, their requests and those requests' issues.
export async function visibleLab(sc: DataScope | null): Promise<{ indents: Set<string>; reqOk: (r: any) => boolean } | null> {
  if (!sc) return null
  const { data } = await dbSelectAll<any>('lab_indents', {}, 'id,unit,party_name,branch')
  const indents = new Set<string>((data || []).filter((i: any) => labVisible(sc, { unit: i.unit, party: i.party_name, branch: i.branch })).map((i: any) => i.id))
  return { indents, reqOk: (r: any) => !!r && (r.indent_id ? indents.has(r.indent_id) : (!sc.branches.length && labVisible(sc, { unit: r.unit, party: r.party }))) }
}
export async function requestVisible(sc: DataScope | null, requestId: string): Promise<boolean> {
  if (!sc) return true
  const v = await visibleLab(sc)
  const { data } = await dbSelect<any>('lab_requests', { id: `eq.${requestId}`, limit: '1' }, 'id,indent_id,unit,party')
  return !!v && v.reqOk(data?.[0])
}
// each request's parcel (lab_dispatches) → r._dispatch, for the planned dates
// (lib/labPlan.ts) and the Lab Submitted page. Quietly nothing before section 34.
export async function withDispatch(rows: any[]): Promise<any[]> {
  rows = await withPartyDispatch(rows)
  const ids = [...new Set(rows.map(r => r.dispatch_id).filter(Boolean))] as string[]
  if (!ids.length) return rows
  const { data } = await dbSelect<any>('lab_dispatches', { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})` },
    'id,sent_at,mode,courier,docket_no,cards,sent_to_name,sent_to_email,sent_to_mobile,branch,remark,sent_by,received_at,received_by,received_via')
  const m = new Map((data || []).map((d: any) => [d.id, d]))
  return rows.map(r => r.dispatch_id ? { ...r, _dispatch: m.get(r.dispatch_id) || null } : r)
}
// each request's dispatch to the party (lab_party_dispatches, section 36) → r._party
export async function withPartyDispatch(rows: any[]): Promise<any[]> {
  const ids = [...new Set(rows.map(r => r.party_dispatch_id).filter(Boolean))] as string[]
  if (!ids.length) return rows
  const { data } = await dbSelect<any>('lab_party_dispatches', { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})` })
  const m = new Map((data || []).map((d: any) => [d.id, d]))
  return rows.map(r => r.party_dispatch_id ? { ...r, _party: m.get(r.party_dispatch_id) || null } : r)
}
export const PARTY_MODES = ['Courier', 'Transport', 'By hand', 'Own staff', 'Other']
export const noPartyTable = (e: string) => /lab_party_dispatches|party_dispatch_id/i.test(e) && /(does not exist|not find|schema cache|column)/i.test(e)
  ? 'Dispatch to Party is not set up yet — run dyeflow-section36-lab-dispatch-to-party.sql in Supabase first.' : e
export const DISPATCH_LINK_DAYS = 30
export const noDispatchTable = (e: string) => /lab_dispatches|dispatch_id/i.test(e) && /(does not exist|not find|schema cache|column)/i.test(e)
  ? 'Lab dip dispatch is not set up yet — run dyeflow-section34-mail-and-lab-dispatch.sql in Supabase first.' : e

// working days for the planned dates (lib/labPlan.ts): factory holidays + "Sunday is a holiday"
export async function workdays() {
  const [h, sundayOff] = await Promise.all([loadHolidays(null), loadSundayOff()])
  return { holidays: (h.rows || []).map((x: any) => String(x.holiday_date).slice(0, 10)), sundayOff }
}
// every Lab Number used on a request (1st Submission), for the duplicate check
// and the Order Sheet's "Lab not approved" tag. key = letters + digits only.
export async function labNumberIndex() {
  const { data, error } = await dbSelectAll<any>('lab_requests', { 'fms_data->labNumbers': 'not.is.null' },
    'id,indent_id,unit,party,shade_pantone,cancelled,ln:fms_data->labNumbers,ap:fms_data->>approvedLabNumber,dec:fms_data->>labDecision,decAt:fms_data->>labDecisionAt')
  const rows: { key: string; no: string; id: string; indent_id: string | null; unit: string | null; party: string | null; shade: string | null; approved: boolean; approvedAt: string | null }[] = []
  for (const r of data || []) {
    if (r.cancelled || !Array.isArray(r.ln)) continue
    for (const no of r.ln) {
      const key = labNoKey(no)
      if (!key) continue
      rows.push({ key, no: String(no), id: r.id, indent_id: r.indent_id || null, unit: r.unit, party: r.party, shade: r.shade_pantone,
        approved: r.dec === 'approved' && labNoKey(r.ap) === key, approvedAt: r.dec === 'approved' ? (r.decAt || null) : null })
    }
  }
  return { rows, error }
}
export const notYours = () => NextResponse.json({ ok: false, error: 'This is outside your data access (unit / party / branch).' }, { status: 403 })
// what a restricted (unit / party / branch) login may do in Lab; everything else is Lab's work
export const UNIT_ACTIONS = ['create_indent', 'update_indent', 'create_request', 'create_requests', 'post_message', 'mark_received', 'edit_request', 'cancel_request', 'reopen_indent', 'party_dispatch', 'undo_party_dispatch']
// A4: who may edit / cancel requests and edit / reopen indents (only before Lab FMS):
// User Management → "Lab — edit / cancel requests" (Edit), or an admin
export const EDIT_PAGE = '/lab/edit-requests'
export const canEditRequests = (u: any) => !!u && (u.isAdmin || hasPage(u, [EDIT_PAGE + '$'], 'edit'))
export const noEditRight = () => NextResponse.json({ ok: false, error: 'You don\'t have "Lab — edit / cancel requests" (User Management).' }, { status: 403 })
export const CANCEL_REASONS = ['Programme Cancel', 'Duplicate', 'Wrong entry', 'Other']

// A request with an OPEN issue never moves on to Lab FMS (it waits on the
// Requested page until every issue is solved).
export async function withOpenIssues(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const { data } = await dbSelectAll<any>('lab_issues',
    { request_id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`, solved: 'not.is.true' }, 'request_id')
  return new Set((data || []).map((x: any) => x.request_id))
}

// Confirm (move to Lab FMS) the rows that have both ticks and no open issue.
export async function confirmReady(ids: string[], now: string, who: string | null = null): Promise<{ moved: string[]; blocked: string[] }> {
  const blockedSet = await withOpenIssues(ids)
  const ok = ids.filter(x => !blockedSet.has(x))
  let moved: string[] = []
  if (ok.length) {
    const { data } = await sb<any[]>('/lab_requests', {
      method: 'PATCH',
      params: { id: `in.(${ok.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`, sample_received: 'is.true', parameters_ok: 'is.true', confirmed: 'not.is.true', cancelled: 'not.is.true', select: 'id' },
      body: JSON.stringify({ confirmed: true, confirmed_at: now, confirmed_by: who }),
    })
    moved = Array.isArray(data) ? data.map((m: any) => m.id) : []
  }
  // "blocked" = both ticks done but held back by an open issue
  let blocked: string[] = []
  if (blockedSet.size) {
    const { data } = await dbSelect<any>('lab_requests', { id: `in.(${[...blockedSet].map(x => `"${x}"`).join(',')})`, sample_received: 'is.true', parameters_ok: 'is.true' }, 'id')
    blocked = (data || []).map((x: any) => x.id)
  }
  return { moved, blocked }
}

// Lab ids (LAB-IND-001, LR-0001, ISSUE-0001) are handed out HERE: the next
// number after the highest one in the table, and if two saves pick the same
// number at once the second simply takes the next one (it used to be worked
// out in the browser — a clash failed with "duplicate" or lost the issue).
export async function insertWithNextId(table: string, prefix: string, width: number, row: Record<string, any>) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: ids, error: e1 } = await dbSelectAll<any>(table, { id: `like.${prefix}*` }, 'id')
    if (e1) return { data: null, error: e1, id: '' }
    const max = Math.max(0, ...(ids || []).map((x: any) => parseInt(String(x.id).slice(prefix.length).replace(/\D/g, ''), 10) || 0))
    const id = prefix + String(max + 1).padStart(width, '0')
    const { data, error } = await dbInsert(table, { ...row, id })
    if (!error) return { data, error: null, id }
    if (!/duplicate|already exists/i.test(error)) return { data: null, error, id: '' }
    await new Promise(r => setTimeout(r, 20 + Math.random() * 80))   // someone took it — read again
  }
  return { data: null, error: 'Could not get a free number — please try again.', id: '' }
}

/** what every action handler gets (app/api/lab/route.ts POST) */
export interface LabCtx { req: NextRequest; g0: any; action: string; id: any; payload: any; me: string | null; sc: DataScope | null }
