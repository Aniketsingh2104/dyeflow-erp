/**
 * lib/labLinks.ts — private links sent to branch people (no login):
 *   /lab-reply/<token>    reply to a Lab issue           (lab_issues.reply_token_hash)
 *   /lab-receive/<token>  "lab dip received" for a parcel (lab_dispatches.token_hash)
 * The token is worked out from the record and its expiry with a server secret,
 * so the mail and the WhatsApp share give the SAME link (a second share no
 * longer kills the link in the mail). Only its SHA-256 is stored.
 * Secret: LINK_SECRET on Vercel, else the Supabase server key.
 */
import crypto from 'crypto'
import { hashToken } from '@/lib/labIssues'

const secret = () => process.env.LINK_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || 'dyeflow-links'
export function linkToken(kind: 'issue' | 'dispatch', id: string, expires: string): string {
  return crypto.createHmac('sha256', secret()).update(`${kind}:${id}:${new Date(expires).toISOString()}`).digest('base64url')
}
/** the link still valid for this record (same expiry + hash) or null */
export function currentToken(kind: 'issue' | 'dispatch', id: string, expires: string | null | undefined, storedHash: string | null | undefined, minLeftMs = 86400_000): string | null {
  if (!expires || !storedHash || new Date(expires).getTime() - Date.now() < minLeftMs) return null
  const t = linkToken(kind, id, expires)
  return hashToken(t) === storedHash ? t : null
}
export { hashToken }
/** the app's address for links in mails: APP_URL on Vercel, else the request's own */
export const appUrl = (req?: Request | null) => (process.env.APP_URL || (req ? new URL(req.url).origin : '') || 'https://dyeflow-erp-gzeh.vercel.app').replace(/\/$/, '')
