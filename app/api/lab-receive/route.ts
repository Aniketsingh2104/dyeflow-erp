/**
 * /api/lab-receive — "lab dips received" for ONE parcel (no login; public in
 * proxy.ts). Reached only with the parcel's private token (lib/labLinks.ts),
 * valid 30 days.
 *   GET  ?token=…     the parcel and its requests
 *   POST { token }    received (by the person it was sent to)
 */
import { NextRequest, NextResponse } from 'next/server'
import { dbSelect, dbUpdate, sb } from '@/lib/supabase'
import { hashToken } from '@/lib/labLinks'
import { rateHit, clientIp } from '@/lib/rateLimit'

async function parcelByToken(token: string) {
  if (!token || token.length < 20) return { error: 'This link is not valid.', status: 404 }
  const { data, error } = await dbSelect<any>('lab_dispatches', { token_hash: `eq.${hashToken(token)}`, limit: '1' })
  if (error) return { error: 'Could not open this link — try again.', status: 500 }
  const d = data?.[0]
  if (!d) return { error: 'This link is not valid (the parcel may have been cancelled).', status: 404 }
  if (d.token_expires_at && new Date(d.token_expires_at).getTime() < Date.now() && !d.received_at) return { error: 'This link has expired — tell the Lab you received the lab dips.', status: 410 }
  return { d }
}

export async function GET(req: NextRequest) {
  if (await rateHit(`labrecv-get:${clientIp(req)}`, 120, 600)) return NextResponse.json({ ok: false, error: 'Too many tries — wait a few minutes.' }, { status: 429 })
  const r: any = await parcelByToken(new URL(req.url).searchParams.get('token') || '')
  if (!r.d) return NextResponse.json({ ok: false, error: r.error }, { status: r.status })
  const d = r.d
  const { data: rs } = await dbSelect<any>('lab_requests', { dispatch_id: `eq.${d.id}`, order: 'id.asc' }, 'id,party,quality,shade_pantone,fms_data')
  return NextResponse.json({ ok: true,
    parcel: { id: d.id, sent_at: d.sent_at, mode: d.mode, courier: d.courier, docket_no: d.docket_no, cards: d.cards, remark: d.remark, to: d.sent_to_name, branch: d.branch, received_at: d.received_at, received_by: d.received_by },
    requests: (rs || []).map((x: any) => ({ id: x.id, party: x.party, quality: x.quality, shade: x.shade_pantone, labNos: x.fms_data?.labNumbers || [] })) })
}

export async function POST(req: NextRequest) {
  if (await rateHit(`labrecv-post:${clientIp(req)}`, 30, 600)) return NextResponse.json({ ok: false, error: 'Too many tries — wait a few minutes.' }, { status: 429 })
  const body = await req.json().catch(() => ({}))
  const r: any = await parcelByToken(String(body.token || ''))
  if (!r.d) return NextResponse.json({ ok: false, error: r.error }, { status: r.status })
  const d = r.d
  if (d.received_at) return NextResponse.json({ ok: true, already: true, at: d.received_at })
  const now = new Date().toISOString()
  const who = d.sent_to_name || 'Branch'
  const { error } = await dbUpdate('lab_dispatches', { id: d.id }, { received_at: now, received_by: who, received_via: 'link' })
  if (error) return NextResponse.json({ ok: false, error: 'Not saved — try again.' }, { status: 500 })
  await sb('/audit_log', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ username: `${who} (received link)`, action: 'lab_dispatch_received', entity_type: 'lab_dispatch', entity_id: d.id, new_value: 'via link' }) })
  return NextResponse.json({ ok: true, at: now })
}
