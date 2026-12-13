/**
 * /api/lab-reply — the branch person's reply page (no login; public in proxy.ts).
 * Everything is reached only through the private token of ONE issue
 * (lib/labIssues.ts): valid until the issue is solved or 30 days pass.
 *
 * GET  ?token=…                       → the issue, its request and the thread
 * POST { token, body, images[] }      → a reply from the branch person
 */
import { NextRequest, NextResponse } from 'next/server'
import { dbSelect } from '@/lib/supabase'
import { issueByToken, issueContext, addMessage } from '@/lib/labIssues'
import { rateHit, clientIp } from '@/lib/rateLimit'

export async function GET(req: NextRequest) {
  const token = new URL(req.url).searchParams.get('token') || ''
  if (await rateHit(`labreply-get:${clientIp(req)}`, 120, 600)) return NextResponse.json({ ok: false, error: 'Too many tries — wait a few minutes.' }, { status: 429 })
  const r = await issueByToken(token)
  if (!r.issue || r.error && r.status !== 410) return NextResponse.json({ ok: false, error: r.error }, { status: r.status || 404 })
  const issue = r.issue
  const ctx = await issueContext(issue)
  const { data: msgs } = await dbSelect<any>('lab_issue_messages', { issue_id: `eq.${issue.id}`, order: 'created_at.asc' }, 'id,author,author_kind,body,images,created_at')
  return NextResponse.json({
    ok: true, closed: !!r.error, closedText: r.error || null,
    issue: { id: issue.id, description: issue.description, priority: issue.priority, status: issue.status, raised_by: issue.raised_by, created_at: issue.created_at },
    request: ctx.request ? { id: ctx.request.id, party: ctx.request.party, quality: ctx.request.quality, shade: ctx.request.shade_pantone, unit: ctx.request.unit } : null,
    name: issue.reply_to_name || ctx.person?.name || 'Branch',
    messages: msgs || [],
  })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  if (await rateHit(`labreply-post:${clientIp(req)}`, 30, 600)) return NextResponse.json({ ok: false, error: 'Too many replies — wait a few minutes.' }, { status: 429 })
  const r = await issueByToken(String(body.token || ''))
  if (r.error || !r.issue) return NextResponse.json({ ok: false, error: r.error }, { status: r.status || 404 })
  const ctx = await issueContext(r.issue)
  const author = r.issue.reply_to_name || ctx.person?.name || 'Branch'
  const m = await addMessage(r.issue, { author, kind: 'branch', via: 'link', body: body.body, images: Array.isArray(body.images) ? body.images : [] })
  if (m.error) return NextResponse.json({ ok: false, error: m.error }, { status: 400 })
  return NextResponse.json({ ok: true })
}
