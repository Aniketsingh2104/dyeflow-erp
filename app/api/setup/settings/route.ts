import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbUpsert, dbSelect, auditLog } from '@/lib/supabase'
import { greigeSettingsFrom } from '@/lib/greigeServer'
import { imsSettingsFrom } from '@/lib/imsCalc'

export async function GET(req: NextRequest) {
  { const g = await guard(req, 'settings', 'GET'); if (g.deny) return g.deny }
  const { searchParams } = new URL(req.url)
  const key = searchParams.get('key') || 'factory'

  const { data, error } = await dbSelect('settings', { key: `eq.${key}` })
  if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
  const row = data?.[0]
  return NextResponse.json({ ok: true, value: row?.value ?? null })
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const { key, value } = body
  if (!key) return NextResponse.json({ ok: false, error: 'key required' }, { status: 400 })

  // Settings are admin only, except the process durations the Date
  // Calculator page saves (Edit on /date-calculator) — POLICY in lib/access.ts
  const g = await guard(req, 'settings', (key === 'processDurations' || key === 'dateRules') ? 'processDurations' : 'POST'); if (g.deny) return g.deny
  // First Process Block / Unblock: only the switch is kept, with who changed it and when
  const stored = key === 'firstProcessGate'
    ? { block: value?.block !== false, by: g.user?.username || null, at: new Date().toISOString() }
    : key === 'greigeOpen' ? { days: Math.min(60, Math.max(0, parseInt(value?.days, 10) || 0)) }
    : key === 'greige' ? greigeSettingsFrom(value)
    : key === 'ims' ? imsSettingsFrom(value)
    : value
  if (key === 'firstProcessGate') await auditLog({ action: 'edit', entity_type: 'setting', field: 'firstProcessGate',
    new_value: stored.block ? 'Block (planned date needed)' : 'Unblock (no date needed)' })

  const { error } = await dbUpsert('settings', {
    key, value: stored, updated_at: new Date().toISOString(),
  }, 'key')
  if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
  return NextResponse.json({ ok: true })
}
