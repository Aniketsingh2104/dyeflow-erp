import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbInsert, dbUpdate, dbDelete } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { cleanCleaningDays } from '@/lib/workdays'

const COLS = 'id,name,capacity,status,machine_type,is_active,numbering_base_date,nozzles,reel_speed,section,created_at'
// section45: cleaning days / hours and ⏱ hours per batch of this machine
const NEW_COLS = ',cleaning_days,cleaning_hours,hours_by_code'

/** Machine Master numbering fields → clean values (anything else is left as sent) */
function cleanNumbering(patch: Record<string, any>) {
  if ('cleaning_days' in patch) { const d = cleanCleaningDays(patch.cleaning_days); patch.cleaning_days = d.length ? d : null }
  if ('cleaning_hours' in patch) { const h = parseFloat(patch.cleaning_hours); patch.cleaning_hours = isFinite(h) && h >= 0 && h <= 24 ? h : null }
  if ('hours_by_code' in patch) {
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(patch.hours_by_code || {})) { const h = parseFloat(v as any); if (k && isFinite(h) && h > 0 && h <= 240) out[String(k).slice(0, 20)] = h }
    patch.hours_by_code = out
  }
  return patch
}

export async function GET(req: NextRequest) {
  { const g = await guard(req, 'machines', 'GET'); if (g.deny) return g.deny }
  let { data, error } = await dbSelect('machines', { order: 'name.asc' }, COLS + NEW_COLS)
  let setup = ''
  if (error && /cleaning_|hours_by_code/.test(error)) {          // section45 not run yet
    ({ data, error } = await dbSelect('machines', { order: 'name.asc' }, COLS))
    setup = 'Run dyeflow-section45-machine-cleaning-hours.sql in the Supabase SQL Editor to use cleaning days and machine hours.'
  }
  if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
  return NextResponse.json({ ok: true, data, ...(setup ? { setup } : {}) })
}

export async function POST(req: NextRequest) {
  // Setup master — admin only (checked on the server — lib/auth.ts)
  { const deny = await requireAdmin(req); if (deny) return deny }
  const { action, ...payload } = await req.json()

  if (action === 'create') {
    const { data, error } = await dbInsert('machines', payload)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, data })
  }

  if (action === 'update') {
    const { id, ...patch } = payload
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { error } = await dbUpdate('machines', { id }, cleanNumbering(patch))
    if (error) return NextResponse.json({ ok: false, error: /cleaning_|hours_by_code/.test(error)
      ? 'Run dyeflow-section45-machine-cleaning-hours.sql in the Supabase SQL Editor first.' : error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  if (action === 'delete') {
    const { error } = await dbDelete('machines', { id: payload.id })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
