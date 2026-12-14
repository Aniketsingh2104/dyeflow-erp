/**
 * /api/lab/image — Lab images (private bucket 'lab-images', lib/labImages.ts).
 *
 * POST  multipart: file, folder? ('indents' default | 'issues' | 'party' = courier slip)  → { ok, path }   (Edit on Lab)
 * GET   ?path=indents/… | issues/…  → the image (any signed-in staff user)
 */
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { uploadLabImage, streamLabImage } from '@/lib/labImages'
import { okImagePath } from '@/lib/labIssues'

export async function POST(req: NextRequest) {
  { const g = await guard(req, 'lab', 'upload_image'); if (g.deny) return g.deny }
  const form = await req.formData().catch(() => null)
  const f = form?.get('folder')
  const folder = f === 'issues' ? 'issues' : f === 'party' ? 'party' : 'indents'
  const r = await uploadLabImage(form?.get('file') as any, folder)
  if (r.error) return NextResponse.json({ ok: false, error: r.error }, { status: 400 })
  return NextResponse.json({ ok: true, path: r.path })
}

export async function GET(req: NextRequest) {
  { const g = await guard(req, 'lab', 'GET'); if (g.deny) return g.deny }
  const path = new URL(req.url).searchParams.get('path') || ''
  if (!okImagePath(path)) return NextResponse.json({ ok: false, error: 'Bad image path' }, { status: 400 })
  return streamLabImage(path) as any
}
