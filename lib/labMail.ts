/**
 * lib/labMail.ts — the Lab mails (C4). Every one goes through lib/mailer.ts,
 * so its switch on Setup → Mail Log decides whether it goes, and every
 * attempt is in the Mail Log. Callers run these in the background (after()),
 * so a slow or failed mail never holds up the Lab work.
 *
 *   lab_in_fms    request(s) moved to Lab FMS         → Request Given By
 *   lab_issue     an issue was raised (reply link)     → Request Given By
 *   lab_dispatch  lab dips sent ("tap when received")  → the person they were sent to
 *   lab_decision  approved / rejected                  → Request Given By + Unit head
 *   lab_morning   open requests of a unit, mornings    → Unit head
 * Addresses: Branch & Unit Master (person email, unit head email).
 */
import { dbSelect, dbSelectAll } from '@/lib/supabase'
import { mailAllowed, trySendMail, mailHtml, EMAIL_RE } from '@/lib/mailer'
import { currentTask, workDaysFrom } from '@/lib/labPlan'

const q = (ids: string[]) => `in.(${[...new Set(ids)].map(x => `"${String(x).replace(/"/g, '')}"`).join(',')})`
const fmt = (v: any) => v ? new Date(v).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
const okMail = (v: any) => EMAIL_RE.test(String(v || '').trim()) ? String(v).trim() : null

export type Person = { name: string; email: string | null; mobile: string | null; branch: string | null; memberId: string | null }
/** indent id → its Request Given By person (Branch Master) */
export async function peopleOfIndents(indentIds: string[]): Promise<Map<string, Person>> {
  const out = new Map<string, Person>()
  const ids = [...new Set(indentIds.filter(Boolean))]
  if (!ids.length) return out
  const { data: inds } = await dbSelect<any>('lab_indents', { id: q(ids) }, 'id,request_given_by,request_given_by_id,branch,unit')
  const mids = (inds || []).map((i: any) => i.request_given_by_id).filter(Boolean)
  const { data: mem } = mids.length ? await dbSelect<any>('lab_branch_members', { id: q(mids) }, 'id,name,email,mobile') : { data: [] as any[] }
  const byId = new Map((mem || []).map((m: any) => [m.id, m]))
  for (const i of inds || []) {
    const m: any = i.request_given_by_id ? byId.get(i.request_given_by_id) : null
    out.set(i.id, { name: m?.name || i.request_given_by || '', email: okMail(m?.email), mobile: m?.mobile || null, branch: i.branch || null, memberId: m?.id || null })
  }
  return out
}
/** unit name (lower case) → head */
export async function unitHeads(): Promise<Map<string, { name: string | null; email: string | null }>> {
  const { data } = await dbSelect<any>('lab_units', {}, 'name,head_name,head_email')
  return new Map((data || []).map((u: any) => [String(u.name || '').trim().toLowerCase(), { name: u.head_name || null, email: okMail(u.head_email) }]))
}

const reqRows = (rs: any[]) => [['Request', 'Party', 'Quality', 'Shade / Pantone'], ...rs.map(r => [r.id, r.party || '', r.quality || '', r.shade_pantone || ''])]

/** requests moved to Lab FMS — one mail per person */
export async function mailInFms(ids: string[], by: string | null) {
  if (!ids.length || !(await mailAllowed('lab_in_fms')).ok) return
  const { data: rs } = await dbSelect<any>('lab_requests', { id: q(ids) }, 'id,indent_id,unit,party,quality,shade_pantone')
  const people = await peopleOfIndents((rs || []).map((r: any) => r.indent_id))
  const groups = new Map<string, { p: Person; rs: any[] }>()
  for (const r of rs || []) {
    const p = people.get(r.indent_id)
    const k = p?.email || `none:${r.indent_id}`
    if (!groups.has(k)) groups.set(k, { p: p || { name: '', email: null, mobile: null, branch: null, memberId: null }, rs: [] })
    groups.get(k)!.rs.push(r)
  }
  for (const { p, rs: list } of groups.values()) {
    const ids1 = list.map(r => r.id)
    await trySendMail({ to: p.email ? [p.email] : [],
      subject: list.length === 1 ? `Lab: ${ids1[0]} is in Lab (${list[0].party || ''} · ${list[0].shade_pantone || ''})` : `Lab: ${list.length} of your requests are in Lab`,
      html: mailHtml({ title: list.length === 1 ? 'Your lab request is in Lab' : `${list.length} of your lab requests are in Lab`,
        intro: `Dear ${p.name || 'Sir / Madam'},\nLab has received the sample and checked the parameters. Work on the lab dip has started.`, rows: reqRows(list) }),
      log: { kind: 'Lab request in Lab FMS', switch: 'lab_in_fms', screen: 'Lab Requested', record: ids1.join(', ').slice(0, 200), party: list[0].party || undefined, by } })
  }
}

/** an issue raised on a request, with the private reply link */
export async function mailIssue(issue: any, link: string, by: string | null) {
  if (!(await mailAllowed('lab_issue')).ok) return
  const { data: rq } = await dbSelect<any>('lab_requests', { id: `eq.${issue.request_id}`, limit: '1' }, 'id,indent_id,unit,party,quality,shade_pantone')
  const r = rq?.[0]; if (!r) return
  const p = (await peopleOfIndents([r.indent_id])).get(r.indent_id)
  await trySendMail({ to: p?.email ? [p.email] : [],
    subject: `Lab issue on ${r.id} — your reply is needed (${r.party || ''} · ${r.shade_pantone || ''})`,
    html: mailHtml({ title: `Issue ${issue.id} on lab request ${r.id}`,
      intro: `Dear ${p?.name || 'Sir / Madam'},\nLab has a question about this request. Work on it is on hold until it is answered.\n\nIssue: ${issue.description}`,
      rows: reqRows([r]), button: { label: 'Reply to the Lab', url: link }, foot: 'The reply link works without a login until the issue is solved (30 days at most). Do not forward it.' }),
    log: { kind: 'Lab issue raised', switch: 'lab_issue', screen: 'Lab', record: `${issue.id} · ${r.id}`, party: r.party || undefined, by } })
}

/** lab dips sent in one parcel, with the "received" link */
export async function mailDispatch(d: any, link: string, by: string | null) {
  if (!(await mailAllowed('lab_dispatch')).ok) return
  const { data: rs } = await dbSelect<any>('lab_requests', { dispatch_id: `eq.${d.id}`, order: 'id.asc' }, 'id,party,quality,shade_pantone,fms_data')
  const how = [d.mode, d.courier, d.docket_no && `Docket ${d.docket_no}`].filter(Boolean).join(' · ')
  await trySendMail({ to: d.sent_to_email ? [d.sent_to_email] : [],
    subject: `Lab dips sent — ${(rs || []).length} request(s) · ${how}`,
    html: mailHtml({ title: `Lab dips sent to you (${d.id})`,
      intro: `Dear ${d.sent_to_name || 'Sir / Madam'},\nThe lab dips below were sent on ${fmt(d.sent_at)}.\n${how}${d.cards ? `\nCards: ${d.cards}` : ''}${d.remark ? `\nRemark: ${d.remark}` : ''}\n\nWhen they reach you, please tap the button below — one tap, no login.`,
      rows: [['Request', 'Party', 'Quality', 'Shade / Pantone', 'Lab No'], ...(rs || []).map((r: any) => [r.id, r.party || '', r.quality || '', r.shade_pantone || '', (r.fms_data?.labNumbers || []).join(', ')])],
      button: { label: 'Received ✓', url: link }, foot: 'The link works without a login for 30 days. Do not forward it.' }),
    log: { kind: 'Lab dip sent', switch: 'lab_dispatch', screen: 'Lab Submitted', record: `${d.id} · ${(rs || []).map((r: any) => r.id).join(', ')}`.slice(0, 200), party: rs?.[0]?.party || undefined, by } })
}

/** approved / rejected */
export async function mailDecision(id: string, by: string | null) {
  if (!(await mailAllowed('lab_decision')).ok) return
  const { data: rq } = await dbSelect<any>('lab_requests', { id: `eq.${id}`, limit: '1' }, 'id,indent_id,unit,party,quality,shade_pantone,fms_data')
  const r = rq?.[0]; if (!r) return
  const fd = r.fms_data || {}
  if (!fd.labDecision) return
  const p = (await peopleOfIndents([r.indent_id])).get(r.indent_id)
  const head = (await unitHeads()).get(String(r.unit || '').trim().toLowerCase())
  const to = [p?.email, head?.email].filter(Boolean) as string[]
  const ok = fd.labDecision === 'approved'
  const what = ok ? `approved — Lab No ${fd.approvedLabNumber || ''}` : `rejected — ${fd.rejectionAction === 'redevelop' ? `recheck ${fd.redevelopRequestId || ''} started` : 'cancelled'}`
  await trySendMail({ to, subject: `Lab ${r.id} ${what} (${r.party || ''} · ${r.shade_pantone || ''})`,
    html: mailHtml({ title: `Lab request ${r.id} ${what}`, intro: `Dear ${p?.name || 'Sir / Madam'},\nLab request ${r.id} was ${what} on ${fmt(fd.labDecisionAt)}.`, rows: reqRows([r]) }),
    log: { kind: ok ? 'Lab approved' : 'Lab rejected', switch: 'lab_decision', screen: 'Lab Submitted', record: r.id, party: r.party || undefined, by } })
}

/** every morning: each unit head gets the unit's open requests (only when there are any) */
export async function mailMorningSummaries(): Promise<{ sent: number; skipped: string[] }> {
  const skipped: string[] = []
  if (!(await mailAllowed('lab_morning')).ok) return { sent: 0, skipped: ['switched off'] }
  const [{ data: rq }, { data: iss }, { data: st }, heads] = await Promise.all([
    dbSelectAll<any>('lab_requests', { cancelled: 'not.is.true', 'fms_data->>labDecision': 'is.null', order: 'created_at.asc' }),
    dbSelectAll<any>('lab_issues', { solved: 'not.is.true' }, 'id,request_id,status,created_at,last_message_at'),
    dbSelect<any>('lab_settings', {}),
    unitHeads(),
  ])
  const { loadHolidays, loadSundayOff } = await import('@/lib/holidays')
  const [h, sundayOff] = await Promise.all([loadHolidays(null), loadSundayOff()])
  const wd = workDaysFrom({ holidays: (h.rows || []).map((x: any) => String(x.holiday_date).slice(0, 10)), sundayOff })
  const settings: Record<string, string> = {}
  for (const s of st || []) settings[s.key] = s.value
  const dIds = [...new Set((rq || []).map((r: any) => r.dispatch_id).filter(Boolean))] as string[]
  const { data: ds } = dIds.length ? await dbSelect<any>('lab_dispatches', { id: q(dIds) }, 'id,sent_at,received_at') : { data: [] as any[] }
  const dmap = new Map((ds || []).map((d: any) => [d.id, d]))
  const pIds = [...new Set((rq || []).map((r: any) => r.party_dispatch_id).filter(Boolean))] as string[]
  const { data: pds } = pIds.length ? await dbSelect<any>('lab_party_dispatches', { id: q(pIds) }, 'id,dispatched_at') : { data: [] as any[] }
  const pmap = new Map((pds || []).map((d: any) => [d.id, d]))
  const byUnit = new Map<string, any[]>()
  for (const r of rq || []) { const k = String(r.unit || '').trim().toLowerCase(); if (!byUnit.has(k)) byUnit.set(k, []); byUnit.get(k)!.push({ ...r, _dispatch: r.dispatch_id ? dmap.get(r.dispatch_id) || null : null, _party: r.party_dispatch_id ? pmap.get(r.party_dispatch_id) || null : null }) }
  let sent = 0
  const now = Date.now()
  for (const [unit, list] of byUnit) {
    const head = heads.get(unit)
    if (!head?.email) { skipped.push(`${unit || '(no unit)'}: no head email`); continue }
    const rows = list.map(r => ({ r, t: currentTask(r, (iss || []).filter((i: any) => i.request_id === r.id), settings, wd) }))
    const late = rows.filter(x => x.t && now > x.t.planned.getTime())
    const waitingUnit = (iss || []).filter((i: any) => i.status === 'open' && list.some(r => r.id === i.request_id))
    const count = (f: (r: any) => boolean) => list.filter(f).length
    const unitName = list[0]?.unit || unit
    const res = await trySendMail({ to: [head.email],
      subject: `Lab — ${unitName}: ${list.length} open request(s)${late.length ? `, ${late.length} late` : ''}`,
      html: mailHtml({ title: `Lab summary for ${unitName}`,
        intro: `Good morning ${head.name || ''},\n` +
          `On Lab Requested: ${count(r => !r.confirmed)} · In Lab FMS: ${count(r => r.confirmed && !r.fms_data?.firstSubmissionAt)} · Lab dip made, waiting for approval: ${count(r => !!r.fms_data?.firstSubmissionAt)}\n` +
          `Issues waiting for your unit's reply: ${waitingUnit.length}\nLate now: ${late.length}`,
        rows: late.length ? [['Request', 'Party', 'Shade', 'Waiting at', 'Waiting on', 'Planned'], ...late.slice(0, 40).map(x => [x.r.id, x.r.party || '', x.r.shade_pantone || '', x.t!.stage, x.t!.waitingOn, fmt(x.t!.planned)])] : undefined }),
      log: { kind: 'Lab morning summary', switch: 'lab_morning', screen: 'Scheduled job', record: unitName, by: 'Scheduled job (09:00)' } })
    if (res === 'sent') sent++
  }
  return { sent, skipped }
}
