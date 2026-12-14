/**
 * /api/lab-health — Setup → Data Health (admin only).
 *   GET                      last nightly check + the Lab backups there are
 *   GET  ?download=<file>    one backup file (JSON)
 *   POST { action: 'run' }     run the check now
 *   POST { action: 'backup' }  make today's backup now
 */
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { auditLog } from '@/lib/supabase'
import { runHealthCheck, saveHealth, lastHealth } from '@/lib/labHealth'
import { makeBackup, listBackups, downloadBackup } from '@/lib/labBackup'

export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await guard(req, 'lab-health', 'GET'); if (g.deny) return g.deny
  const dl = new URL(req.url).searchParams.get('download')
  if (dl) { await auditLog({ action: 'download', entity_type: 'lab_backup', entity_id: dl }); return downloadBackup(dl) }
  const [health, backups] = await Promise.all([lastHealth(), listBackups()])
  return NextResponse.json({ ok: true, health, backups })
}

export async function POST(req: NextRequest) {
  const g = await guard(req, 'lab-health', 'POST'); if (g.deny) return g.deny
  const b = await req.json().catch(() => ({}))
  if (b.action === 'run') {
    const r = await runHealthCheck()
    if (r.error) return NextResponse.json({ ok: false, error: r.error }, { status: 500 })
    await saveHealth(r)
    return NextResponse.json({ ok: true, health: r })
  }
  if (b.action === 'backup') {
    const day = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)
    const r = await makeBackup(day)
    if (r.error) return NextResponse.json({ ok: false, error: r.error }, { status: 500 })
    await auditLog({ action: 'backup', entity_type: 'lab_backup', entity_id: r.file || day, new_value: JSON.stringify(r.rows || {}).slice(0, 300) })
    return NextResponse.json({ ok: true, ...r, backups: await listBackups() })
  }
  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
