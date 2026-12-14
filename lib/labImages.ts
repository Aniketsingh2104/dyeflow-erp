/**
 * lib/labImages.ts — Lab images in the private Supabase Storage bucket
 * 'lab-images' (server only): indent images (indents/…) and photos in issue
 * replies (issues/…). The browser has already made them small (lib/imageCompress).
 */
import crypto from 'crypto'
import { SUPABASE_URL, SUPABASE_API_KEY } from '@/lib/supabase'

const BUCKET = 'lab-images'
const MAX = 5 * 1024 * 1024
const TYPES: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }
const auth = () => ({ apikey: SUPABASE_API_KEY, Authorization: `Bearer ${SUPABASE_API_KEY}` })

export async function uploadLabImage(file: File | null | string, folder: 'indents' | 'issues' | 'party'): Promise<{ path?: string; error?: string }> {
  if (!file || typeof file === 'string') return { error: 'No image received.' }
  const ext = TYPES[file.type]
  if (!ext) return { error: 'Only JPG, PNG or WebP images.' }
  if (file.size > MAX) return { error: 'Image is larger than 5 MB.' }
  const path = `${folder}/${crypto.randomUUID()}.${ext}`
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': file.type, 'x-upsert': 'false', 'cache-control': '31536000' },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null)
  if (!res || !res.ok) {
    const t = res ? await res.text().catch(() => '') : 'network error'
    console.error('[lab image] upload failed', res?.status, t)
    return { error: /bucket not found|not_found/i.test(t)
      ? 'Image store is not set up yet — run dyeflow-section30-lab-branch-unit-master.sql in Supabase first.'
      : 'Image could not be saved — try again.' }
  }
  return { path }
}

/** stream a stored image back (the caller has already checked access) */
export async function streamLabImage(path: string): Promise<Response> {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`, { headers: auth(), cache: 'no-store' }).catch(() => null)
  if (!res || !res.ok) return Response.json({ ok: false, error: 'Image not found' }, { status: 404 })
  return new Response(res.body, {
    headers: { 'Content-Type': res.headers.get('content-type') || 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' },
  })
}
