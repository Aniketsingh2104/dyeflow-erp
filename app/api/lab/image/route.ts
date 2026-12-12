/**
 * /api/lab/image — the Lab Indent image (private Supabase Storage bucket
 * 'lab-images', created by dyeflow-section30…sql).
 *
 * POST  multipart: file (the browser has already resized it — ~200–400 KB)
 *       → { ok, path }   (Edit on Lab)
 * GET   ?path=indents/…  → the image (any signed-in staff user)
 */
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { SUPABASE_URL, SUPABASE_API_KEY } from '@/lib/supabase'

const BUCKET = 'lab-images'
const MAX = 5 * 1024 * 1024
const TYPES: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }
const auth = () => ({ apikey: SUPABASE_API_KEY, Authorization: `Bearer ${SUPABASE_API_KEY}` })
const okPath = (p: string) => /^indents\/[0-9a-f-]{36}\.(webp|jpg|png)$/.test(p)

export async function POST(req: NextRequest) {
  { const g = await guard(req, 'lab', 'upload_image'); if (g.deny) return g.deny }
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!file || typeof file === 'string') return NextResponse.json({ ok: false, error: 'No image received.' }, { status: 400 })
  const ext = TYPES[file.type]
  if (!ext) return NextResponse.json({ ok: false, error: 'Only JPG, PNG or WebP images.' }, { status: 400 })
  if (file.size > MAX) return NextResponse.json({ ok: false, error: 'Image is larger than 5 MB.' }, { status: 400 })
  const path = `indents/${crypto.randomUUID()}.${ext}`
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': file.type, 'x-upsert': 'false', 'cache-control': '31536000' },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null)
  if (!res || !res.ok) {
    const t = res ? await res.text().catch(() => '') : 'network error'
    console.error('[lab image] upload failed', res?.status, t)
    const missing = /bucket not found|not_found/i.test(t)
    return NextResponse.json({ ok: false, error: missing
      ? 'Image store is not set up yet — run dyeflow-section30-lab-branch-unit-master.sql in Supabase first.'
      : 'Image could not be saved — try again.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, path })
}

export async function GET(req: NextRequest) {
  { const g = await guard(req, 'lab', 'GET'); if (g.deny) return g.deny }
  const path = new URL(req.url).searchParams.get('path') || ''
  if (!okPath(path)) return NextResponse.json({ ok: false, error: 'Bad image path' }, { status: 400 })
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`, { headers: auth(), cache: 'no-store' }).catch(() => null)
  if (!res || !res.ok) return NextResponse.json({ ok: false, error: 'Image not found' }, { status: 404 })
  return new NextResponse(res.body, {
    headers: {
      'Content-Type': res.headers.get('content-type') || 'image/webp',
      // the file at a path never changes (a new image gets a new path)
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  })
}
