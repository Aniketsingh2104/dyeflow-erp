/**
 * lib/labBackup.ts — nightly copy of every Lab table (D6) into the private
 * storage bucket 'lab-backups' (section 35): one JSON file per day,
 * lab-backup-YYYY-MM-DD.json, the last 30 days kept. Restore with
 * scripts/lab-restore.mjs (shows what it would do first; --apply writes).
 */
import { dbSelectAll, SUPABASE_URL, SUPABASE_API_KEY } from '@/lib/supabase'

const BUCKET = 'lab-backups'
export const BACKUP_TABLES = ['lab_indents', 'lab_requests', 'lab_issues', 'lab_issue_messages', 'lab_dispatches', 'lab_recipes', 'lab_settings',
  'lab_units', 'lab_branches', 'lab_branch_members', 'lab_designations'] as const
const KEEP_DAYS = 30
const auth = () => ({ apikey: SUPABASE_API_KEY, Authorization: `Bearer ${SUPABASE_API_KEY}` })

export async function makeBackup(dayIST: string): Promise<{ file?: string; bytes?: number; rows?: Record<string, number>; error?: string; removed?: number }> {
  const tables: Record<string, any[]> = {}
  const rows: Record<string, number> = {}
  for (const t of BACKUP_TABLES) {
    const { data, error } = await dbSelectAll<any>(t, {})
    if (error && !/does not exist|not find|schema cache/i.test(error)) return { error: `${t}: ${error}` }
    tables[t] = data || []; rows[t] = tables[t].length
  }
  const body = JSON.stringify({ made_at: new Date().toISOString(), day: dayIST, tables })
  const file = `lab-backup-${dayIST}.json`
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${file}`, {
    method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json', 'x-upsert': 'true' }, body,
  }).catch(() => null)
  if (!res || !res.ok) {
    const t = res ? await res.text().catch(() => '') : 'network error'
    return { error: /bucket not found|not_found/i.test(t) ? 'Backup store is not set up — run dyeflow-section35-lab-data-safety.sql.' : `Upload failed: ${t.slice(0, 200)}` }
  }
  // keep the last 30 days
  let removed = 0
  const list = await listBackups()
  const cutoff = new Date(Date.parse(dayIST + 'T00:00:00Z') - KEEP_DAYS * 86400000).toISOString().slice(0, 10)
  const old = list.filter(f => f.day < cutoff).map(f => f.name)
  if (old.length) {
    const del = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: old }) }).catch(() => null)
    if (del?.ok) removed = old.length
  }
  return { file, bytes: body.length, rows, removed }
}

export async function listBackups(): Promise<{ name: string; day: string; bytes: number | null }[]> {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${BUCKET}`, {
    method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: '', limit: 200, sortBy: { column: 'name', order: 'desc' } }),
  }).catch(() => null)
  if (!res || !res.ok) return []
  const j = await res.json().catch(() => [])
  return (Array.isArray(j) ? j : []).filter((f: any) => /^lab-backup-\d{4}-\d{2}-\d{2}\.json$/.test(f.name))
    .map((f: any) => ({ name: f.name, day: f.name.slice(11, 21), bytes: f.metadata?.size ?? null }))
}

export async function downloadBackup(name: string): Promise<Response> {
  if (!/^lab-backup-\d{4}-\d{2}-\d{2}\.json$/.test(name)) return Response.json({ ok: false, error: 'Not a backup file' }, { status: 400 })
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${name}`, { headers: auth(), cache: 'no-store' }).catch(() => null)
  if (!res || !res.ok) return Response.json({ ok: false, error: 'Backup not found' }, { status: 404 })
  return new Response(res.body, { headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${name}"` } })
}
