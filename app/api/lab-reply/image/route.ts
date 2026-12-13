/**
 * /api/lab-reply/image — photos on the reply page (no login; token only).
 * POST multipart: token, file        → { ok, path }
 * GET  ?token=…&path=issues/…        → a photo of THAT issue's thread only
 */
import { NextRequest, NextResponse } from 'next/server'
import { dbSelect } from '@/lib/supabase'
import { issueByToken, okImagePath } from '@/lib/labIssues'
import { uploadLabImage, streamLabImage } from '@/lib/labImages'
import { rateHit, clientIp } from '@/lib/rateLimit'

export async function POST(req: NextRequest) {
  if (await rateHit(`labreply-img:${clientIp(req)}`, 20, 600)) return NextResponse.json({ ok: false, error: 'Too many photos — wait a few minutes.' }, { status: 429 })
  const form = await req.formData().catch(() => null)
  const r = await issueByToken(String(form?.get('token') || ''))
  if (r.error) return NextResponse.json({ ok: false, error: r.error }, { status: r.status || 404 })
  const u = await uploadLabImage(form?.get('file') as any, 'issues')
  if (u.error) return NextResponse.json({ ok: false, error: u.error }, { status: 400 })
  return NextResponse.json({ ok: true, path: u.path })
}

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const path = sp.get('path') || ''
  if (!okImagePath(path) || !path.startsWith('issues/')) return NextResponse.json({ ok: false, error: 'Bad image path' }, { status: 400 })
  const r = await issueByToken(sp.get('token') || '')
  if (!r.issue) return NextResponse.json({ ok: false, error: r.error }, { status: r.status || 404 })
  const { data } = await dbSelect<any>('lab_issue_messages', { issue_id: `eq.${r.issue.id}`, images: `cs.{"${path}"}`, limit: '1' }, 'id')
  if (!data?.length) return NextResponse.json({ ok: false, error: 'Image not found' }, { status: 404 })
  return streamLabImage(path) as any
}
