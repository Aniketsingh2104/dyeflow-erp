/**
 * lib/labIssues.ts — Lab issue threads (server only).
 *
 * Status: open (waiting for the unit) → replied (waiting for Lab) → solved.
 *   a Lab message → 'open' · a unit / branch message → 'replied' · Mark Solved → 'solved'
 * An issue that is not solved keeps its request out of Lab FMS (api/lab confirmReady).
 *
 * Reply link (no login): a random token sent on WhatsApp; only its SHA-256 is
 * stored. It works for that one issue until it is solved or 30 days pass.
 */
import crypto from 'crypto'
import { dbSelect, dbInsert, dbUpdate } from '@/lib/supabase'
import { scopeOf } from '@/lib/scope'

export const REPLY_LINK_DAYS = 30
export const MAX_IMAGES = 3
export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex')
export const newToken = () => crypto.randomBytes(24).toString('base64url')
export const noIssueTable = (e: string) => /lab_issue_messages|reply_token|status|raised_by/i.test(e) && /(does not exist|not find|schema cache|column)/i.test(e)
  ? 'Issue replies are not set up yet — run dyeflow-section32-lab-issue-replies.sql in Supabase first.' : e
export const okImagePath = (p: string) => /^(indents|issues|party)\/[0-9a-f-]{36}\.(webp|jpg|png)$/.test(p)

/** ERP user → 'lab' or 'unit' */
export async function userKind(uid: string): Promise<{ username: string; kind: 'lab' | 'unit'; isAdmin: boolean }> {
  const { data } = await dbSelect<any>('dyeflow_users', { id: `eq.${uid}`, limit: '1' }, 'username,role,unit,party,scope_mode,permissions')
  const u = data?.[0] || {}
  const isAdmin = u.role === 'admin'
  // a login with restricted Data access (lib/scope.ts) is unit staff; everyone else is Lab
  return { username: u.username || 'user', isAdmin, kind: scopeOf(u) ? 'unit' : 'lab' }
}

export async function addMessage(issue: any, m: { author: string; kind: 'lab' | 'unit' | 'branch'; via: 'erp' | 'link'; body: string; images: string[] }) {
  const body = String(m.body || '').trim().slice(0, 4000)
  const images = (m.images || []).filter(okImagePath).slice(0, MAX_IMAGES)
  if (!body && !images.length) return { error: 'Write a reply or add a photo.' }
  if (issue.status === 'solved' || issue.solved) return { error: 'This issue is already solved.' }
  const { data, error } = await dbInsert('lab_issue_messages', { issue_id: issue.id, author: m.author, author_kind: m.kind, via: m.via, body, images })
  if (error) return { error: noIssueTable(error) }
  const now = new Date().toISOString()
  await dbUpdate('lab_issues', { id: issue.id }, {
    status: m.kind === 'lab' ? 'open' : 'replied', last_message_at: now, last_message_by: m.author,
  })
  return { data }
}

/** the issue behind a reply link, or an error text */
export async function issueByToken(token: string): Promise<{ issue?: any; error?: string; status?: number }> {
  if (!token || token.length < 20) return { error: 'This link is not valid.', status: 404 }
  const { data, error } = await dbSelect<any>('lab_issues', { reply_token_hash: `eq.${hashToken(token)}`, limit: '1' })
  if (error) return { error: noIssueTable(error), status: 500 }
  const issue = data?.[0]
  if (!issue) return { error: 'This link is not valid (a newer link may have been sent).', status: 404 }
  if (issue.solved || issue.status === 'solved') return { error: 'This issue is already solved — thank you.', status: 410, issue }
  if (issue.reply_expires_at && new Date(issue.reply_expires_at).getTime() < Date.now()) return { error: 'This link has expired — ask the Lab to send a new one.', status: 410 }
  return { issue }
}

/** the request + indent person behind an issue (for the reply page / WhatsApp) */
export async function issueContext(issue: any) {
  const { data: rq } = await dbSelect<any>('lab_requests', { id: `eq.${issue.request_id}`, limit: '1' },
    'id,indent_id,unit,party,quality,shade_pantone,yarn_design,light_source,light_source_other')
  const req = rq?.[0] || null
  let person: any = null
  if (req?.indent_id) {
    const { data: ind } = await dbSelect<any>('lab_indents', { id: `eq.${req.indent_id}`, limit: '1' }, 'request_given_by,request_given_by_id,branch')
    const i = ind?.[0]
    if (i?.request_given_by_id) {
      const { data: m } = await dbSelect<any>('lab_branch_members', { id: `eq.${i.request_given_by_id}`, limit: '1' }, 'name,mobile,email')
      person = m?.[0] ? { ...m[0], branch: i.branch } : null
    }
    if (!person && i?.request_given_by) person = { name: i.request_given_by, mobile: null, email: null, branch: i.branch }
  }
  return { request: req, person }
}
