// Restore Lab data from a nightly backup (D6) — Setup → Data Health → ⬇ Download.
//
//   node scripts/lab-restore.mjs lab-backup-2026-12-14.json --indent LAB-IND-012          (shows what it would do)
//   node scripts/lab-restore.mjs lab-backup-2026-12-14.json --indent LAB-IND-012 --apply  (writes)
//   … --request LR-0142        one request (+ its issues, messages, parcel)
//   … --all                    every Lab table
//
// Rows are put back as they were in the backup (same id → replaced, missing → added).
// Nothing is deleted. Needs SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_KEY)
// in .env.local. Every restore is written to the Audit Log.
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const file = args.find(a => a.endsWith('.json'))
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
const apply = args.includes('--apply')
if (!file || !(opt('--indent') || opt('--request') || args.includes('--all'))) {
  console.log('Usage: node scripts/lab-restore.mjs <backup.json> (--indent LAB-IND-012 | --request LR-0142 | --all) [--apply]'); process.exit(1)
}
const env = {}
for (const l of (fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8') : '').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(l); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
const URL_ = process.env.SUPABASE_URL || env.SUPABASE_URL
const KEY = process.env.SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || env.SUPABASE_SERVICE_KEY
if (!URL_ || !KEY) { console.error('SUPABASE_URL and SUPABASE_SECRET_KEY are needed (in .env.local).'); process.exit(1) }
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }

const b = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))
const T = b.tables || {}
console.log(`Backup of ${b.day} (made ${b.made_at})`)
let pick = {}
if (args.includes('--all')) pick = T
else {
  const reqs = opt('--indent') ? (T.lab_requests || []).filter(r => r.indent_id === opt('--indent')) : (T.lab_requests || []).filter(r => r.id === opt('--request'))
  const rIds = new Set(reqs.map(r => r.id))
  const issues = (T.lab_issues || []).filter(i => rIds.has(i.request_id))
  const iIds = new Set(issues.map(i => i.id))
  const dIds = new Set(reqs.map(r => r.dispatch_id).filter(Boolean))
  pick = {
    lab_indents: (T.lab_indents || []).filter(i => i.id === (opt('--indent') || reqs[0]?.indent_id)),
    lab_dispatches: (T.lab_dispatches || []).filter(d => dIds.has(d.id)),
    lab_requests: reqs, lab_issues: issues,
    lab_issue_messages: (T.lab_issue_messages || []).filter(m => iIds.has(m.issue_id)),
  }
}
// parents before children
const ORDER = ['lab_units', 'lab_branches', 'lab_designations', 'lab_branch_members', 'lab_settings', 'lab_indents', 'lab_dispatches', 'lab_requests', 'lab_issues', 'lab_issue_messages', 'lab_recipes']
const keyOf = (t) => t === 'lab_settings' ? 'key' : 'id'
let total = 0
for (const t of ORDER) {
  const rows = pick[t] || []
  if (!rows.length) continue
  total += rows.length
  const k = keyOf(t)
  const ids = rows.map(r => r[k])
  let have = new Set()
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100).map(x => `"${String(x).replace(/"/g, '')}"`).join(',')
    const r = await fetch(`${URL_}/rest/v1/${t}?select=${k}&${k}=in.(${encodeURIComponent(part)})`, { headers: H })
    const j = await r.json().catch(() => [])
    for (const x of Array.isArray(j) ? j : []) have.add(String(x[k]))
  }
  const add = ids.filter(x => !have.has(String(x))).length
  console.log(`${t.padEnd(20)} ${rows.length} row(s): ${add} missing now → added, ${rows.length - add} there now → replaced by the backup`)
  if (apply) {
    for (let i = 0; i < rows.length; i += 200) {
      const r = await fetch(`${URL_}/rest/v1/${t}?on_conflict=${k}`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(i, i + 200)) })
      if (!r.ok) { console.error(`  ✕ ${t}: ${await r.text()}`); process.exit(1) }
    }
  }
}
if (!total) { console.log('Nothing in the backup matches that.'); process.exit(1) }
if (apply) {
  await fetch(`${URL_}/rest/v1/audit_log`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ username: 'restore script', action: 'restore', entity_type: 'lab_backup', entity_id: b.day,
    new_value: args.filter(a => a !== '--apply').join(' ').slice(0, 300) }) })
  console.log(`✓ Restored ${total} row(s).`)
} else console.log('\nNothing written yet — add --apply to restore.')
