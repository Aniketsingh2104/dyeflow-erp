/**
 * lib/labReport.ts — the Lab Report (C3): how long each Lab step takes, how
 * often it is on time, per unit / branch / party, per Lab user, and issues.
 * Requests are picked by REQUEST DATE (created_at, India time) in the range.
 * Planned dates are the same as everywhere (lib/labPlan.ts, working days).
 * Cancelled requests are counted only in "Cancelled", never in times.
 * Also the monthly mail (switch "lab_monthly", recipients on Setup → Mail Log).
 */
import { dbSelect, dbSelectAll } from '@/lib/supabase'
import { plannedDates, workDaysFrom, addWork } from '@/lib/labPlan'
import { loadHolidays, loadSundayOff } from '@/lib/holidays'
import { mailAllowed, mailSwitches, trySendMail, mailHtml } from '@/lib/mailer'
import { appUrl } from '@/lib/labLinks'

const IST = 5.5 * 3600000
const dayStart = (ymd: string) => Date.parse(ymd + 'T00:00:00Z') - IST
const ms = (v: any) => { const t = v ? new Date(v).getTime() : NaN; return isNaN(t) ? null : t }
const num = (v: any, d: number) => { const n = parseInt(v); return isNaN(n) ? d : n }
const inList = (ids: string[]) => `in.(${ids.map(x => `"${String(x).replace(/"/g, '')}"`).join(',')})`

export interface ReportFilter { from: string; to: string; unit?: string; branch?: string; party?: string }
export const STEPS = ['Check-in (Sample + Parameters)', 'Greige fabric received', 'Chart No + Delivery Date', '1st Submission', 'Lab dip sent', 'Received by branch', 'Dispatched to party', 'Approve / Reject'] as const

type StepHit = { id: string; hours: number; lateHours: number | null; by: string | null }

export async function buildReport(f: ReportFilter, reqOk?: (r: any) => boolean) {
  const from = dayStart(f.from), to = dayStart(f.to) + 86400000
  const [{ data: rqAll, error }, { data: inds }, { data: st }, h, sundayOff] = await Promise.all([
    dbSelectAll<any>('lab_requests', { and: `(created_at.gte.${new Date(from).toISOString()},created_at.lt.${new Date(to).toISOString()})`, order: 'created_at.asc' }),
    dbSelectAll<any>('lab_indents', {}, 'id,unit,party_name,branch,request_given_by'),
    dbSelect<any>('lab_settings', {}),
    loadHolidays(null), loadSundayOff(),
  ])
  if (error) throw new Error(error)
  const wd = workDaysFrom({ holidays: (h.rows || []).map((x: any) => String(x.holiday_date).slice(0, 10)), sundayOff })
  const settings: Record<string, string> = {}
  for (const s of st || []) settings[s.key] = s.value
  const ind = new Map((inds || []).map((i: any) => [i.id, i]))
  const low = (v: any) => String(v || '').trim().toLowerCase()
  let rq = (rqAll || []).filter((r: any) => !reqOk || reqOk(r))
  if (f.unit) rq = rq.filter((r: any) => low(r.unit) === low(f.unit))
  if (f.branch) rq = rq.filter((r: any) => low(ind.get(r.indent_id)?.branch) === low(f.branch))
  if (f.party) rq = rq.filter((r: any) => low(r.party).includes(low(f.party)))

  // parcels + issues of these requests
  const dIds = [...new Set(rq.map((r: any) => r.dispatch_id).filter(Boolean))] as string[]
  const dmap = new Map<string, any>()
  for (let i = 0; i < dIds.length; i += 150) {
    const { data } = await dbSelect<any>('lab_dispatches', { id: inList(dIds.slice(i, i + 150)) })
    for (const d of data || []) dmap.set(d.id, d)
  }
  rq = rq.map((r: any) => ({ ...r, _dispatch: r.dispatch_id ? dmap.get(r.dispatch_id) || null : null }))
  const pIds = [...new Set(rq.map((r: any) => r.party_dispatch_id).filter(Boolean))] as string[]
  const pmap = new Map<string, any>()
  for (let i = 0; i < pIds.length; i += 150) {
    const { data } = await dbSelect<any>('lab_party_dispatches', { id: inList(pIds.slice(i, i + 150)) })
    for (const d of data || []) pmap.set(d.id, d)
  }
  rq = rq.map((r: any) => ({ ...r, _party: r.party_dispatch_id ? pmap.get(r.party_dispatch_id) || null : null }))
  const rIds = rq.map((r: any) => r.id)
  const issues: any[] = []
  for (let i = 0; i < rIds.length; i += 150) {
    const { data } = await dbSelect<any>('lab_issues', { request_id: inList(rIds.slice(i, i + 150)) })
    issues.push(...(data || []))
  }
  const msgs: any[] = []
  const iIds = issues.map(i => i.id)
  for (let i = 0; i < iIds.length; i += 150) {
    const { data } = await dbSelect<any>('lab_issue_messages', { issue_id: inList(iIds.slice(i, i + 150)), order: 'created_at.asc' }, 'issue_id,author_kind,created_at')
    msgs.push(...(data || []))
  }

  // ── per step ──
  const steps = new Map<string, StepHit[]>(STEPS.map(s => [s, []]))
  const hit = (step: string, r: any, start: any, end: any, planned: Date | null, by: any) => {
    const a = ms(start), b = ms(end)
    if (a === null || b === null || b < a) return
    steps.get(step)!.push({ id: r.id, hours: (b - a) / 3600000, lateHours: planned ? (b - planned.getTime()) / 3600000 : null, by: by || null })
  }
  for (const r of rq) {
    if (r.cancelled) continue
    const fd = r.fms_data || {}, d = r._dispatch
    const pl = plannedDates(r, settings, wd)
    if (!r.is_recheck && r.confirmed) hit(STEPS[0], r, r.created_at, r.confirmed_at, addWork(r.created_at, num(settings.requested_overdue_days, 2), wd), r.confirmed_by || r.parameters_ok_by)
    if (fd.fabricRequired === 'Yes') hit(STEPS[1], r, r.confirmed_at, fd.fabricReceivedAt, pl.fabric, fd.fabricReceivedBy)
    if (fd.chartNumber && fd.deliveryDate) hit(STEPS[2], r, fd.fabricRequired === 'Yes' ? fd.fabricReceivedAt : r.confirmed_at, fd.deliveryDateEnteredAt, pl.delivery, fd.deliveryDateBy || fd.chartNumberBy)
    hit(STEPS[3], r, fd.deliveryDateEnteredAt, fd.firstSubmissionAt, pl.submission, fd.firstSubmissionBy)
    if (d) { hit(STEPS[4], r, fd.firstSubmissionAt, d.sent_at, pl.sent, d.sent_by); hit(STEPS[5], r, d.sent_at, d.received_at, pl.received, d.received_by) }
    if (r._party && d?.received_at) hit(STEPS[6], r, d.received_at, r._party.dispatched_at, pl.toParty, r._party.created_by)
    if (fd.labDecision) hit(STEPS[7], r, r._party?.dispatched_at || d?.received_at || d?.sent_at || fd.firstSubmissionAt, fd.labDecisionAt || fd.labApprovalAt, pl.approval, fd.labDecisionBy || fd.labApprovalBy)
  }
  const avg = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
  const stepRows = STEPS.map(s => {
    const xs = steps.get(s)!
    const planned = xs.filter(x => x.lateHours !== null)
    const onTime = planned.filter(x => x.lateHours! <= 0).length
    return { step: s, done: xs.length, avgHours: avg(xs.map(x => x.hours)), onTimePct: planned.length ? Math.round(onTime / planned.length * 100) : null,
      late: planned.filter(x => x.lateHours! > 0).map(x => x.id), worst: planned.filter(x => x.lateHours! > 0).sort((a, b) => b.lateHours! - a.lateHours!).slice(0, 10) }
  })

  // ── per unit / branch / party ──
  const group = (keyOf: (r: any) => string) => {
    const m = new Map<string, any[]>()
    for (const r of rq) { const k = keyOf(r) || '(none)'; if (!m.has(k)) m.set(k, []); m.get(k)!.push(r) }
    return [...m.entries()].map(([k, list]) => {
      const live = list.filter(r => !r.cancelled)
      const appr = live.filter(r => r.fms_data?.labDecision === 'approved')
      const days = appr.map(r => { const a = ms(r.created_at), b = ms(r.fms_data?.labDecisionAt || r.fms_data?.labApprovalAt); return a !== null && b !== null ? (b - a) / 86400000 : null }).filter((x): x is number => x !== null)
      return { key: k, requests: list.length, ids: list.map(r => r.id),
        approved: appr.length, approvedFirstTime: appr.filter(r => !r.is_recheck).length,
        rejected: live.filter(r => r.fms_data?.labDecision === 'rejected').length, rechecks: list.filter(r => r.is_recheck).length,
        cancelled: list.filter(r => r.cancelled).length, open: live.filter(r => !r.fms_data?.labDecision).length,
        avgDaysToApproval: avg(days) }
    }).sort((a, b) => b.requests - a.requests)
  }
  const byUnit = group(r => r.unit || '')
  const byBranch = group(r => ind.get(r.indent_id)?.branch || '')
  const byParty = group(r => r.party || '').slice(0, 50)

  // ── per Lab user ──
  const users = new Map<string, { user: string; steps: number; planned: number; onTime: number }>()
  for (const xs of steps.values()) for (const x of xs) {
    if (!x.by) continue
    const u = users.get(x.by) || { user: x.by, steps: 0, planned: 0, onTime: 0 }
    u.steps++; if (x.lateHours !== null) { u.planned++; if (x.lateHours <= 0) u.onTime++ }
    users.set(x.by, u)
  }
  const byUser = [...users.values()].map(u => ({ ...u, onTimePct: u.planned ? Math.round(u.onTime / u.planned * 100) : null })).sort((a, b) => b.steps - a.steps)

  // ── issues ──
  const replyH: number[] = [], solveH: number[] = []
  for (const i of issues) {
    const first = msgs.find(m => m.issue_id === i.id && m.author_kind !== 'lab')
    const a = ms(i.created_at)
    if (a !== null && first) replyH.push((ms(first.created_at)! - a) / 3600000)
    if (a !== null && i.solved && ms(i.solved_at) !== null) solveH.push((ms(i.solved_at)! - a) / 3600000)
  }
  const issueStats = { raised: issues.length, open: issues.filter(i => !i.solved).length, solved: issues.filter(i => i.solved).length,
    avgUnitReplyHours: avg(replyH), avgSolveHours: avg(solveH), requestsWithIssue: new Set(issues.map(i => i.request_id)).size }

  const live = rq.filter((r: any) => !r.cancelled)
  const appr = live.filter((r: any) => r.fms_data?.labDecision === 'approved')
  const totals = { requests: rq.length, approved: appr.length, approvedFirstTime: appr.filter((r: any) => !r.is_recheck).length,
    rejected: live.filter((r: any) => r.fms_data?.labDecision === 'rejected').length, rechecks: rq.filter((r: any) => r.is_recheck).length,
    cancelled: rq.filter((r: any) => r.cancelled).length, open: live.filter((r: any) => !r.fms_data?.labDecision).length,
    avgDaysToApproval: byUnit.length ? avg(appr.map((r: any) => (ms(r.fms_data?.labDecisionAt || r.fms_data?.labApprovalAt)! - ms(r.created_at)!) / 86400000).filter((x: number) => isFinite(x))) : null }
  return { filter: f, totals, steps: stepRows, byUnit, byBranch, byParty, byUser, issues: issueStats,
    units: [...new Set((rqAll || []).map((r: any) => r.unit).filter(Boolean))].sort(),
    branches: [...new Set((inds || []).map((i: any) => i.branch).filter(Boolean))].sort() }
}

const hrs = (h: number | null) => h === null ? '-' : h >= 24 ? `${(h / 24).toFixed(1)} days` : `${h.toFixed(1)} h`
const pct = (n: number, d: number) => d ? `${Math.round(n / d * 100)} %` : '-'

/** 1st of the month: last month's report to the recipients on Setup → Mail Log */
export async function mailMonthlyReport(todayIST: string) {
  if (!(await mailAllowed('lab_monthly')).ok) return { skipped: 'switched off' }
  const to = (await mailSwitches()).recipients.lab_monthly || []
  const first = new Date(todayIST + 'T00:00:00Z'); first.setUTCMonth(first.getUTCMonth() - 1)
  const fromYmd = first.toISOString().slice(0, 10)
  const last = new Date(todayIST + 'T00:00:00Z'); last.setUTCDate(0)
  const toYmd = last.toISOString().slice(0, 10)
  const rep = await buildReport({ from: fromYmd, to: toYmd })
  const month = first.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const t = rep.totals
  const res = await trySendMail({ to, subject: `Lab report — ${month}: ${t.requests} requests, ${pct(t.approvedFirstTime, t.approved + t.rejected)} approved first time`,
    html: mailHtml({ title: `Lab report — ${month}`,
      intro: `Requests: ${t.requests} · Approved: ${t.approved} (first time ${t.approvedFirstTime}) · Rejected: ${t.rejected} · Rechecks: ${t.rechecks} · Cancelled: ${t.cancelled} · Still open: ${t.open}\n` +
        `Average request → approval: ${t.avgDaysToApproval === null ? '-' : t.avgDaysToApproval.toFixed(1) + ' days'}\n` +
        `Issues: ${rep.issues.raised} raised · unit reply on average ${hrs(rep.issues.avgUnitReplyHours)} · solved on average ${hrs(rep.issues.avgSolveHours)}`,
      rows: [['Step', 'Done', 'Average time', 'On time'], ...rep.steps.map(s => [s.step, s.done, hrs(s.avgHours), s.onTimePct === null ? '-' : s.onTimePct + ' %']),
        [''], ['Unit', 'Requests', 'Approved (first time)', 'Rejected', 'Rechecks', 'Avg days to approval'],
        ...rep.byUnit.map(u => [u.key, u.requests, `${u.approved} (${u.approvedFirstTime})`, u.rejected, u.rechecks, u.avgDaysToApproval === null ? '-' : u.avgDaysToApproval.toFixed(1)])],
      button: { label: 'Open the Lab Report', url: `${appUrl()}/lab/report?from=${fromYmd}&to=${toYmd}` } }),
    log: { kind: 'Lab monthly report', switch: 'lab_monthly', screen: 'Scheduled job', record: month, by: 'Scheduled job (1st, 09:00)' } })
  return { result: res, to: to.length }
}
