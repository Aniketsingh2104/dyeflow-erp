/**
 * lib/mailer.ts — the ONE way DyeFlow sends mail (server only). Same design
 * as ERP_WEB_REACT (server/src/utils/mailer.js + mailSwitches.js):
 *
 * Switches (settings 'mail_switches' = { all, kinds: { key: bool }, recipients }):
 *   a master switch over every mail, and one switch per kind of mail. They are
 *   set on Setup → Mail Log (admin). When the master or the kind's switch is
 *   OFF, sendMail() refuses before anything leaves — from an event, a schedule
 *   or a Test button alike — and nothing is logged (no mail was attempted).
 *   Nothing saved = everything OFF (section 34 saves "all OFF" too).
 *
 * Sending: Brevo's HTTPS API. Set on Vercel (Settings → Environment Variables),
 * then redeploy — not stored in the database:
 *   BREVO_API_KEY   Brevo → SMTP & API → API Keys
 *   MAIL_FROM       a sender verified in Brevo, e.g. "DyeFlow Lab <erp@company.com>"
 *
 * Mail Log (table mail_log, section 34): every mail sent or tried is written
 * here — SENT or FAILED with the reason. Private links are masked in the text.
 * A log that cannot be written never stops a mail, and a mail that fails never
 * stops the Lab work that caused it (callers send in the background).
 */
import { dbSelect, dbUpsert, sb } from '@/lib/supabase'

export interface MailKind { key: string; label: string; to: string; when: string }
export const MAIL_KINDS: MailKind[] = [
  { key: 'lab_in_fms', label: 'Lab request is in Lab FMS', to: 'Request Given By', when: 'Sample Received + Parameters OK done (request moves to Lab FMS)' },
  { key: 'lab_issue', label: 'Lab issue raised (with reply link)', to: 'Request Given By', when: 'Lab raises an issue on a request' },
  { key: 'lab_dispatch', label: 'Lab dip sent (with "tap when received" link)', to: 'Request Given By', when: 'Lab Submitted → Send lab dips' },
  { key: 'lab_decision', label: 'Lab approved / rejected', to: 'Request Given By + Unit head', when: 'Approve / Reject on Lab Submitted' },
  { key: 'lab_morning', label: 'Morning summary of open Lab requests', to: 'Unit head', when: 'Every working morning 9:00, only when the unit has open requests' },
  { key: 'lab_monthly', label: 'Monthly Lab report', to: 'Recipients typed here', when: '1st of every month, 9:00' },
  { key: 'lab_health', label: 'Data health problems', to: 'Recipients typed here', when: 'Every morning 9:00, only when the nightly check finds a problem' },
]
const KNOWN = new Set(MAIL_KINDS.map(k => k.key))
export const mailKind = (key: string) => MAIL_KINDS.find(k => k.key === key) || null

export interface MailSwitches { all: boolean; kinds: Record<string, boolean>; recipients: Record<string, string[]> }
const KEY = 'mail_switches'

export async function mailSwitches(): Promise<MailSwitches> {
  const { data } = await dbSelect<any>('settings', { key: `eq.${KEY}`, limit: '1' }, 'value')
  const v = data?.[0]?.value || {}
  const kinds: Record<string, boolean> = {}
  for (const k of MAIL_KINDS) kinds[k.key] = v.kinds?.[k.key] === true
  const recipients: Record<string, string[]> = {}
  for (const [k, list] of Object.entries(v.recipients || {})) recipients[k] = Array.isArray(list) ? (list as any[]).map(String) : []
  return { all: v.all === true, kinds, recipients }
}

/** may a mail of this kind go now? why = the sentence shown */
export async function mailAllowed(key: string | null): Promise<{ ok: boolean; why: string | null }> {
  const s = await mailSwitches()
  if (!s.all) return { ok: false, why: 'All mails are switched OFF (Setup → Mail Log). No mail was sent.' }
  if (key && KNOWN.has(key) && !s.kinds[key]) return { ok: false, why: `The "${mailKind(key)!.label}" mail is switched OFF (Setup → Mail Log). No mail was sent.` }
  return { ok: true, why: null }
}

export async function setMailSwitch(change: { all?: boolean; kind?: string; enabled?: boolean; recipients?: { kind: string; list: string[] } }) {
  const cur = await mailSwitches()
  const next: MailSwitches = { all: cur.all, kinds: { ...cur.kinds }, recipients: { ...cur.recipients } }
  if (typeof change.all === 'boolean') next.all = change.all
  if (change.kind !== undefined) {
    if (!KNOWN.has(change.kind)) throw new Error('Unknown kind of mail.')
    if (typeof change.enabled !== 'boolean') throw new Error('Choose ON or OFF.')
    next.kinds[change.kind] = change.enabled
  }
  if (change.recipients) {
    if (!KNOWN.has(change.recipients.kind)) throw new Error('Unknown kind of mail.')
    next.recipients[change.recipients.kind] = cleanList(change.recipients.list)
  }
  const { error } = await dbUpsert('settings', { key: KEY, value: next, updated_at: new Date().toISOString() }, 'key')
  if (error) throw new Error(error)
  return next
}

export const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/
export const cleanList = (list: any): string[] => [...new Set((Array.isArray(list) ? list : String(list || '').split(/[,;\s]+/))
  .map((x: any) => String(x || '').trim().toLowerCase()).filter((x: string) => EMAIL_RE.test(x)))]

export function mailConfigured(): { ok: boolean; missing: string[]; provider: string | null } {
  const missing = ['BREVO_API_KEY', 'MAIL_FROM'].filter(k => !process.env[k])
  return { ok: !missing.length, missing, provider: missing.length ? null : 'Brevo' }
}

function parseFrom(v: string) {
  const s = String(v || '').trim()
  const m = /^(.*)<\s*([^<>\s]+@[^<>\s]+)\s*>$/.exec(s)
  if (m) return { ...(m[1].trim() ? { name: m[1].trim().replace(/^"|"$/g, '') } : {}), email: m[2] }
  return { email: s }
}

export class MailOffError extends Error { mailOff = true; constructor(m: string) { super(m); this.name = 'MailOffError' } }

export interface MailLogInfo { kind: string; switch: string | null; screen?: string; record?: string; party?: string; by?: string | null }

/** sends one mail; throws a readable error. Every attempt (not a switched-off one) is in the Mail Log. */
export async function sendMail({ to, subject, html, text, log }: { to: string[] | string; subject: string; html?: string; text?: string; log: MailLogInfo }) {
  const allowed = await mailAllowed(log.switch)
  if (!allowed.ok) throw new MailOffError(allowed.why!)
  const cfg = mailConfigured()
  const list = cleanList(Array.isArray(to) ? to : [to])
  let out: { message_id: string | null } | null = null
  let failure: Error | null = null
  try {
    if (!cfg.ok) throw new Error(`Email is not set up yet — add ${cfg.missing.join(', ')} in Vercel (Settings → Environment Variables) and redeploy.`)
    if (!list.length) throw new Error('No email address to send to (add it in Branch & Unit Master).')
    const r = await fetch(process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY!, accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ sender: parseFrom(process.env.MAIL_FROM!), to: list.map(email => ({ email })), subject, ...(html ? { htmlContent: html } : { textContent: text || '' }) }),
    })
    const body = await r.json().catch(() => ({}))
    if (!r.ok) {
      const why = body?.message || body?.code || `HTTP ${r.status}`
      throw new Error(`Brevo refused the email: ${why}${r.status === 401 ? ' — check BREVO_API_KEY.' : /sender/i.test(String(why)) ? ' — MAIL_FROM must be a sender verified in Brevo.' : ''}`)
    }
    out = { message_id: body.messageId || null }
  } catch (e: any) { failure = e instanceof Error ? e : new Error(String(e)) }
  await writeLog({ list, subject, html, text, provider: cfg.provider, out, failure, log })
  if (failure) throw failure
  return out
}

/** for events: send without ever throwing (switched OFF → nothing, failure → only in the log) */
export async function trySendMail(m: Parameters<typeof sendMail>[0]): Promise<'sent' | 'off' | 'failed'> {
  try { await sendMail(m); return 'sent' }
  catch (e: any) { return e?.mailOff ? 'off' : 'failed' }
}

const cut = (v: any, n: number) => { const s = String(v ?? '').trim(); return s ? s.slice(0, n) : null }
function plain(text?: string, html?: string) {
  let s = String(text || '').trim()
  if (!s && html) s = html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|h\d|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim()
  s = s.replace(/(\/lab-(?:reply|receive)\/)[A-Za-z0-9_-]{20,}/g, '$1(private link)')
  return s ? s.slice(0, 20000) : null
}
async function writeLog({ list, subject, html, text, provider, out, failure, log }: any) {
  try {
    await sb('/mail_log', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
      status: failure ? 'FAILED' : 'SENT', kind: cut(log?.kind, 80) || 'Other', switch_key: cut(log?.switch, 40), screen: cut(log?.screen, 80),
      record: cut(log?.record, 200), party: cut(log?.party, 200), to_addresses: list.join(', ').slice(0, 2000),
      from_address: cut(process.env.MAIL_FROM, 200), subject: cut(subject, 500), body: plain(text, html), provider,
      message_id: cut(out?.message_id, 300), error: failure ? cut(failure.message, 1000) : null, sent_by: cut(log?.by, 120),
    }) })
  } catch (e: any) { console.error('[mail log] could not write the row:', e?.message || e) }
}

// ── A plain, readable mail layout ─────────────────────────────────────────
const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export { esc as escHtml }
/** rows: the first row is the header */
export function mailHtml({ title, intro, rows, button, foot }: { title: string; intro?: string; rows?: any[][]; button?: { label: string; url: string }; foot?: string }) {
  const table = (rows || []).length > 1 ? `<table style="border-collapse:collapse;width:100%;font-size:13px;margin:12px 0">${(rows || []).map((r, i) =>
    `<tr>${r.map(v => `<td style="padding:6px 8px;border-bottom:1px solid #E5E7EB;${i === 0 ? 'font-weight:700;background:#F3F4F6' : ''}">${esc(v)}</td>`).join('')}</tr>`).join('')}</table>` : ''
  return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;color:#111827">
  <div style="font-size:17px;font-weight:700;margin-bottom:6px">${esc(title)}</div>
  ${intro ? `<div style="font-size:13px;line-height:1.5;white-space:pre-wrap">${esc(intro)}</div>` : ''}
  ${table}
  ${button ? `<p style="margin:16px 0"><a href="${esc(button.url)}" style="background:#2563EB;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:700;font-size:14px;display:inline-block">${esc(button.label)}</a></p>` : ''}
  <div style="font-size:11px;color:#6B7280;margin-top:18px">${esc(foot || 'Sent by DyeFlow ERP (Ginza Industries) — please do not reply to this mail.')}</div>
</div>`
}
