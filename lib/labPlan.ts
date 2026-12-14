/**
 * lib/labPlan.ts — planned dates of a Lab request and which step it is waiting
 * at (Lab FMS, PC page, request panel). Every "+ n days" counts WORKING days:
 * Holiday Master factory holidays and Sundays (when Factory Settings →
 * "Sunday is a holiday" is on) are skipped, same as the Date Calculator. The
 * time of day stays; a planned date never falls on a holiday.
 *   Fabric Received = FMS date + fabric_received_days        (only when Fabric Required = Yes)
 *   Delivery Date   = (Fabric actual or FMS date) + delivery_date_days
 *   1st Submission  = Delivery Date + first_submission_days
 *   Lab dip sent    = 1st Submission actual + dispatch_days
 *   Received        = Sent + dispatch_receive_days            (the branch taps "Received")
 *   To party        = Received + party_dispatch_days               (the unit sends it on — Dispatch to Party)
 *   Lab Approval    = Dispatched to party (else Received, else Sent + dispatch_receive_days, else 1st Submission) + lab_approval_days
 * The request's parcel (lab_dispatches) comes on r._dispatch = { sent_at, received_at },
 * its dispatch to the party (lab_party_dispatches) on r._party = { dispatched_at }.
 * Before Lab FMS:
 *   pending on Lab Requested → overdue after requested_overdue_days
 *   open issue with no new message → overdue after issue_reply_overdue_days
 */
import { buildHolidaySet } from '@/lib/workdays'

export interface LabTask { stage: string; waitingOn: string; planned: Date; page: string }
/** non-working days 'YYYY-MM-DD' (null = count every day) */
export type WorkDays = Set<string> | null
/** from the server's { holidays, sundayOff } (GET /api/lab?type=settings → workdays) */
export const workDaysFrom = (w: any): WorkDays => w ? buildHolidaySet(w.holidays || [], w.sundayOff !== false) : null

const IST = 5.5 * 3600000
const ymdIST = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10)
/** `days` working days after `iso`, same time of day */
export function addWork(iso: any, days: number, wd: WorkDays = null): Date | null {
  if (!iso) return null
  let t = new Date(iso).getTime(); if (isNaN(t)) return null
  for (let i = 0; i < days; i++) {
    t += 86400000
    for (let g = 0; wd && wd.has(ymdIST(t)) && g < 60; g++) t += 86400000
  }
  return new Date(t)
}
const num = (v: any, def: number) => { const n = parseInt(v); return isNaN(n) ? def : n }

/** the four Lab FMS planned dates of a request (null = not due yet / not needed) */
export function plannedDates(r: any, settings: Record<string, string>, wd: WorkDays = null) {
  const fd = r.fms_data || {}
  const fmsDate = r.confirmed_at || r.created_at
  return {
    fabric: fd.fabricRequired === 'Yes' ? addWork(fmsDate, num(settings.fabric_received_days, 1), wd) : null,
    delivery: addWork(fd.fabricRequired === 'Yes' ? fd.fabricReceivedAt : fmsDate, num(settings.delivery_date_days, 1), wd),
    submission: fd.deliveryDate ? addWork(fd.deliveryDate, num(settings.first_submission_days, 1), wd) : null,
    sent: fd.firstSubmissionAt ? addWork(fd.firstSubmissionAt, num(settings.dispatch_days, 1), wd) : null,
    received: r._dispatch?.sent_at ? addWork(r._dispatch.sent_at, num(settings.dispatch_receive_days, 3), wd) : null,
    toParty: r._dispatch?.received_at ? addWork(r._dispatch.received_at, num(settings.party_dispatch_days, 1), wd) : null,
    approval: !fd.firstSubmissionAt ? null
      : r._party?.dispatched_at ? addWork(r._party.dispatched_at, num(settings.lab_approval_days, 1), wd)
      : r._dispatch?.received_at ? addWork(r._dispatch.received_at, num(settings.lab_approval_days, 1), wd)
      : r._dispatch?.sent_at ? addWork(addWork(r._dispatch.sent_at, num(settings.dispatch_receive_days, 3), wd), num(settings.lab_approval_days, 1), wd)
      : addWork(fd.firstSubmissionAt, num(settings.lab_approval_days, 1), wd),
  }
}

/** the step this request is waiting at now (null = nothing pending / no planned date yet) */
export function currentTask(r: any, openIssues: any[], settings: Record<string, string>, wd: WorkDays = null): LabTask | null {
  const fd = r.fms_data || {}
  if (r.cancelled || fd.labDecision) return null
  if (!r.confirmed) {
    const iss = openIssues.filter(i => i.request_id === r.id)
    if (iss.length) {
      // the issue that has waited longest
      const i = iss.slice().sort((a, b) => String(a.last_message_at || a.created_at).localeCompare(String(b.last_message_at || b.created_at)))[0]
      const p = addWork(i.last_message_at || i.created_at, num(settings.issue_reply_overdue_days, 1), wd)
      return p && { stage: i.status === 'replied' ? 'Issue — unit replied, Lab to check' : 'Issue — waiting for unit reply',
        waitingOn: i.status === 'replied' ? 'Lab' : 'Unit / branch', planned: p, page: '/lab/with-issue' }
    }
    const p = addWork(r.created_at, num(settings.requested_overdue_days, 2), wd)
    const missing = [!r.sample_received && 'Sample Received', !r.parameters_ok && 'Parameters OK'].filter(Boolean).join(' + ')
    return p && { stage: `Check-in — ${missing || 'pending'}`, waitingOn: 'Lab', planned: p, page: '/lab/requested' }
  }
  const pl = plannedDates(r, settings, wd)
  if (fd.fabricRequired === 'Yes' && !fd.fabricReceivedAt) {
    return pl.fabric && { stage: 'Greige fabric not received', waitingOn: fd.fabricRequiredSupervisor || 'Supervisor', planned: pl.fabric, page: '/lab/fms' }
  }
  if (!(fd.chartNumber && fd.deliveryDate)) {
    return pl.delivery && { stage: `Chart No / Delivery Date not entered`, waitingOn: 'Lab', planned: pl.delivery, page: '/lab/fms' }
  }
  if (!fd.firstSubmissionAt) {
    return pl.submission && { stage: '1st Submission not done', waitingOn: 'Lab', planned: pl.submission, page: '/lab/fms' }
  }
  // requests submitted before dispatch was tracked (no parcel, decided or
  // waiting) keep the old rule: approval from 1st Submission
  if (!r._dispatch && 'dispatch_id' in r && !r.dispatch_id) {
    return pl.sent && { stage: 'Lab dip not sent', waitingOn: 'Lab', planned: pl.sent, page: '/lab/submitted' }
  }
  if (r._dispatch && !r._dispatch.received_at && pl.received && Date.now() > pl.received.getTime()) {
    return { stage: 'Lab dip sent — receipt not confirmed', waitingOn: r._dispatch.sent_to_name || 'Branch', planned: pl.received, page: '/lab/submitted' }
  }
  // received by the branch, not sent on to the party yet (only once section 36 is there)
  if (r._dispatch?.received_at && !r._party && 'party_dispatch_id' in r && pl.toParty) {
    return { stage: 'Not dispatched to party', waitingOn: r._dispatch.sent_to_name || 'Branch', planned: pl.toParty, page: '/lab/party-dispatch' }
  }
  return pl.approval && { stage: 'Approval / rejection pending', waitingOn: 'Party / branch', planned: pl.approval, page: '/lab/submitted' }
}
