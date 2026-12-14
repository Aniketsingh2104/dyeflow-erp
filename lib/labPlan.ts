/**
 * lib/labPlan.ts — which Lab step a request is waiting at and whether it is
 * overdue (PC page). Same planned-date rules as the Lab FMS page:
 *   Fabric Received = FMS date + fabric_received_days        (only when Fabric Required = Yes)
 *   Delivery Date   = (Fabric actual or FMS date) + delivery_date_days
 *   1st Submission  = Delivery Date + first_submission_days
 *   Lab Approval    = 1st Submission actual + lab_approval_days
 * Before Lab FMS:
 *   pending on Lab Requested → overdue after requested_overdue_days
 *   open issue with no new message → overdue after issue_reply_overdue_days
 */
export interface LabTask { stage: string; waitingOn: string; planned: Date; page: string }

const add = (iso: any, days: number): Date | null => {
  if (!iso) return null
  const d = new Date(iso); if (isNaN(d.getTime())) return null
  d.setDate(d.getDate() + days); return d
}
const num = (v: any, def: number) => { const n = parseInt(v); return isNaN(n) ? def : n }

/** the step this request is waiting at now (null = nothing pending / no planned date yet) */
export function currentTask(r: any, openIssues: any[], settings: Record<string, string>): LabTask | null {
  const fd = r.fms_data || {}
  if (r.cancelled || fd.labDecision) return null
  if (!r.confirmed) {
    const iss = openIssues.filter(i => i.request_id === r.id)
    if (iss.length) {
      // the issue that has waited longest
      const i = iss.slice().sort((a, b) => String(a.last_message_at || a.created_at).localeCompare(String(b.last_message_at || b.created_at)))[0]
      const p = add(i.last_message_at || i.created_at, num(settings.issue_reply_overdue_days, 1))
      return p && { stage: i.status === 'replied' ? 'Issue — unit replied, Lab to check' : 'Issue — waiting for unit reply',
        waitingOn: i.status === 'replied' ? 'Lab' : 'Unit / branch', planned: p, page: '/lab/with-issue' }
    }
    const p = add(r.created_at, num(settings.requested_overdue_days, 2))
    const missing = [!r.sample_received && 'Sample Received', !r.parameters_ok && 'Parameters OK'].filter(Boolean).join(' + ')
    return p && { stage: `Check-in — ${missing || 'pending'}`, waitingOn: 'Lab', planned: p, page: '/lab/requested' }
  }
  const fmsDate = r.confirmed_at || r.created_at
  if (fd.fabricRequired === 'Yes' && !fd.fabricReceivedAt) {
    const p = add(fmsDate, num(settings.fabric_received_days, 1))
    return p && { stage: 'Greige fabric not received', waitingOn: fd.fabricRequiredSupervisor || 'Supervisor', planned: p, page: '/lab/fms' }
  }
  if (!(fd.chartNumber && fd.deliveryDate)) {
    const p = add(fd.fabricRequired === 'Yes' ? fd.fabricReceivedAt : fmsDate, num(settings.delivery_date_days, 1))
    return p && { stage: `Chart No / Delivery Date not entered`, waitingOn: 'Lab', planned: p, page: '/lab/fms' }
  }
  if (!fd.firstSubmissionAt) {
    const p = add(fd.deliveryDate, num(settings.first_submission_days, 1))
    return p && { stage: '1st Submission not done', waitingOn: 'Lab', planned: p, page: '/lab/fms' }
  }
  const p = add(fd.firstSubmissionAt, num(settings.lab_approval_days, 1))
  return p && { stage: 'Approval / rejection pending', waitingOn: 'Party / branch', planned: p, page: '/lab/submitted' }
}
