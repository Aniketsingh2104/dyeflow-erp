/**
 * /api/party-suggestions — party names typed on Lab Indents that are not in
 * Customer Master (matched ignoring case / spaces / symbols — lib/labMasters).
 * Shown as a box on Setup → Customer Master.
 *
 * GET  → { data: [{ name, key, count, last_used }] }
 * POST { action: 'add' | 'ignore', name }   admin, or Edit on Customer Master
 */
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbSelectAll, dbInsert, sb, auditLog } from '@/lib/supabase'
import { partyKey, cleanName, noLabMasterTable } from '@/lib/labMasters'

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

async function suggestions() {
  const [ind, cust, ign] = await Promise.all([
    dbSelectAll<any>('lab_indents', {}, 'party_name,created_at'),
    dbSelectAll<any>('customers', {}, 'name'),
    dbSelectAll<any>('party_suggestion_ignores', {}, 'name_key'),
  ])
  const error = ind.error || cust.error || ign.error
  if (error) return { error: noLabMasterTable(error), data: [] as any[] }
  const known = new Set<string>([...(cust.data || []).map((c: any) => partyKey(c.name)), ...(ign.data || []).map((x: any) => x.name_key)])
  const map = new Map<string, { name: string; key: string; count: number; last_used: string }>()
  for (const r of ind.data || []) {
    const key = partyKey(r.party_name)
    if (!key || known.has(key)) continue
    const cur = map.get(key)
    if (!cur) map.set(key, { name: cleanName(r.party_name), key, count: 1, last_used: r.created_at })
    else { cur.count++; if (r.created_at > cur.last_used) { cur.last_used = r.created_at; cur.name = cleanName(r.party_name) } }
  }
  return { error: null, data: [...map.values()].sort((a, b) => b.last_used.localeCompare(a.last_used)) }
}

export async function GET(req: NextRequest) {
  { const g = await guard(req, 'party-suggestions', 'GET'); if (g.deny) return g.deny }
  const r = await suggestions()
  if (r.error) return bad(r.error, 500)
  return NextResponse.json({ ok: true, data: r.data })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const g = await guard(req, 'party-suggestions', body.action); if (g.deny) return g.deny
  const name = cleanName(body.name)
  const key = partyKey(name)
  if (!key) return bad('name required')

  if (body.action === 'add') {
    const { data: cust } = await dbSelectAll<any>('customers', {}, 'id,name,is_active')
    const hit = (cust || []).find((c: any) => partyKey(c.name) === key)
    if (hit) {
      if (hit.is_active === false) await sb('/customers', { method: 'PATCH', params: { id: `eq.${hit.id}` }, body: JSON.stringify({ is_active: true }) })
      return NextResponse.json({ ok: true, existed: true, name: hit.name })
    }
    const { error } = await dbInsert('customers', { name, is_active: true })
    if (error) return bad(error, 500)
    await auditLog({ action: 'create', entity_type: 'customer', entity_id: name, new_value: name, note: 'added from Lab Indent suggestion' })
    return NextResponse.json({ ok: true, name })
  }

  if (body.action === 'ignore') {
    const { error } = await sb('/party_suggestion_ignores?on_conflict=name_key', {
      method: 'POST', body: JSON.stringify({ name_key: key, name, ignored_by: g.user?.username || null }),
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
    })
    if (error) return bad(noLabMasterTable(error), 500)
    return NextResponse.json({ ok: true })
  }

  return bad('Unknown action')
}
