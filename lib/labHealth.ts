/**
 * lib/labHealth.ts — nightly Lab data health check (D3): looks for things
 * that should never happen. The result is kept in settings 'lab_health'
 * (Setup → Data Health shows it, the admin's bell counts it). Run by the 9:00
 * job (api/lab-mail/cron) or "Run now" on the page.
 */
import { dbSelect, dbSelectAll, dbUpsert } from '@/lib/supabase'
import { labNoKey } from '@/lib/labNo'
import { trySendMail, mailAllowed, mailSwitches, mailHtml } from '@/lib/mailer'

export interface HealthProblem { key: string; title: string; why: string; items: { id: string; note: string }[] }
export interface HealthResult { at: string; problems: HealthProblem[]; checked: number; error?: string }

export async function runHealthCheck(): Promise<HealthResult> {
  const [{ data: rq, error }, { data: ind }, { data: iss }, { data: dsp }, { data: mails }] = await Promise.all([
    dbSelectAll<any>('lab_requests', {}, 'id,indent_id,unit,party,quality,confirmed,cancelled,sample_received,parameters_ok,is_recheck,recheck_from_request_id,dispatch_id,fms_data'),
    dbSelectAll<any>('lab_indents', {}, 'id,unit,party_name,quality,num_lab_dip,closed'),
    dbSelectAll<any>('lab_issues', { solved: 'not.is.true' }, 'id,request_id'),
    dbSelectAll<any>('lab_dispatches', {}, 'id,sent_at'),
    dbSelect<any>('mail_log', { status: 'eq.FAILED', sent_at: `gte.${new Date(Date.now() - 86400000).toISOString()}`, order: 'sent_at.desc', limit: '200' }, 'id,kind,record,error'),
  ])
  if (error) return { at: new Date().toISOString(), problems: [], checked: 0, error }
  const R = rq || []
  const byId = new Map(R.map((r: any) => [r.id, r]))
  const openIss = new Map<string, string[]>()
  for (const i of iss || []) openIss.set(i.request_id, [...(openIss.get(i.request_id) || []), i.id])
  const P: HealthProblem[] = []
  const add = (key: string, title: string, why: string, items: { id: string; note: string }[]) => { if (items.length) P.push({ key, title, why, items }) }
  const live = R.filter((r: any) => !r.cancelled)

  add('fms_open_issue', 'In Lab FMS with an open issue', 'An issue normally keeps a request out of Lab FMS — this one was raised after it moved. Solve it or check the request.',
    live.filter((r: any) => r.confirmed && !r.fms_data?.labDecision && openIss.has(r.id)).map((r: any) => ({ id: r.id, note: openIss.get(r.id)!.join(', ') })))
  add('stuck_ticks', 'Both ticks done but not in Lab FMS', 'Sample Received and Parameters OK are done and no issue is open — it should have moved. Untick and tick again, or tell the admin.',
    live.filter((r: any) => !r.confirmed && r.sample_received && r.parameters_ok && !openIss.has(r.id)).map((r: any) => ({ id: r.id, note: [r.unit, r.party].filter(Boolean).join(' · ') })))
  add('cancelled_in_fms', 'Cancelled but in Lab FMS', 'A cancelled request should not be in Lab FMS.',
    R.filter((r: any) => r.cancelled && r.confirmed && !r.fms_data?.labDecision).map((r: any) => ({ id: r.id, note: '' })))
  const cnt = new Map<string, number>()
  for (const r of live) if (r.indent_id && !r.is_recheck) cnt.set(r.indent_id, (cnt.get(r.indent_id) || 0) + 1)
  add('over_labdip', 'More requests than LabDIP', 'The indent has more requests than its number of LabDIP.',
    (ind || []).filter((i: any) => (cnt.get(i.id) || 0) > (parseInt(i.num_lab_dip) || 0)).map((i: any) => ({ id: i.id, note: `${cnt.get(i.id)} requests, LabDIP ${i.num_lab_dip}` })))
  add('recheck_missing', 'Recheck of a request that does not exist', 'A recheck points to a request that is not there.',
    R.filter((r: any) => r.recheck_from_request_id && !byId.has(r.recheck_from_request_id)).map((r: any) => ({ id: r.id, note: `from ${r.recheck_from_request_id}` })))
  const used = new Set(R.map((r: any) => r.dispatch_id).filter(Boolean))
  add('empty_parcel', 'Parcel with no requests', 'A lab dip parcel has no request in it any more.',
    (dsp || []).filter((d: any) => !used.has(d.id)).map((d: any) => ({ id: d.id, note: String(d.sent_at || '').slice(0, 10) })))
  const lab = new Map<string, Set<string>>()
  for (const r of live) for (const n of (Array.isArray(r.fms_data?.labNumbers) ? r.fms_data.labNumbers : [])) {
    const k = labNoKey(n); if (!k) continue
    if (!lab.has(k)) lab.set(k, new Set()); lab.get(k)!.add(r.id)
  }
  add('lab_no_twice', 'Lab Number on two requests', 'One Lab Number should belong to one request only.',
    [...lab.entries()].filter(([, s]) => s.size > 1).map(([k, s]) => ({ id: k, note: [...s].join(', ') })))
  const indMap = new Map((ind || []).map((i: any) => [i.id, i]))
  add('indent_mismatch', 'Request differs from its indent', 'Unit / party / quality of a request not yet in Lab FMS should match its indent.',
    live.filter((r: any) => { const i: any = indMap.get(r.indent_id); return i && !r.confirmed && (String(i.unit || '') !== String(r.unit || '') || labNoKey(i.party_name) !== labNoKey(r.party) || String(i.quality || '').trim() !== String(r.quality || '').trim()) })
      .map((r: any) => ({ id: r.id, note: `indent ${r.indent_id}` })))
  add('mail_failed', 'Mails that failed in the last 24 hours', 'See Setup → Mail Log for the reason (often: no email address in Branch & Unit Master).',
    (mails || []).map((m: any) => ({ id: m.record || `mail ${m.id}`, note: `${m.kind}: ${String(m.error || '').slice(0, 120)}` })))
  return { at: new Date().toISOString(), problems: P, checked: R.length }
}

export async function saveHealth(r: HealthResult) {
  await dbUpsert('settings', { key: 'lab_health', value: r, updated_at: new Date().toISOString() }, 'key')
}
export async function lastHealth(): Promise<HealthResult | null> {
  const { data } = await dbSelect<any>('settings', { key: 'eq.lab_health', limit: '1' }, 'value')
  return data?.[0]?.value || null
}

/** the morning job: check, keep, and mail the admin list when there is a problem (switch "lab_health") */
export async function healthJob() {
  const r = await runHealthCheck()
  await saveHealth(r)
  if (r.problems.length && (await mailAllowed('lab_health')).ok) {
    const to = (await mailSwitches()).recipients.lab_health || []
    await trySendMail({ to, subject: `DyeFlow data health: ${r.problems.length} problem kind(s) in Lab`,
      html: mailHtml({ title: 'Lab data health — problems found', intro: 'The nightly check found these. Open Setup → Data Health in DyeFlow for links.',
        rows: [['Problem', 'How many', 'First ones'], ...r.problems.map(p => [p.title, p.items.length, p.items.slice(0, 5).map(i => i.id).join(', ')])] }),
      log: { kind: 'Data health', switch: 'lab_health', screen: 'Scheduled job', record: `${r.problems.length} kinds`, by: 'Scheduled job (09:00)' } })
  }
  return { problems: r.problems.length, error: r.error }
}
