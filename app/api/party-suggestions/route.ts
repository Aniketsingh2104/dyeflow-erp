/**
 * /api/party-suggestions — party names used on Lab Indents, Greige entries and
 * orders that are not in Customer Master (matched ignoring case / spaces /
 * symbols — lib/labMasters).
 * Shown as a box on Setup → Customer Master.
 *
 * GET  → { data: [{ name, key, count, last_used, uses: { lab, greige, orders } }] }
 * POST { action: 'add' | 'ignore', name }   admin, or Edit on Customer Master
 */
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbSelectAll, dbInsert, sb, auditLog } from '@/lib/supabase'
import { partyKey, cleanName, noLabMasterTable } from '@/lib/labMasters'

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

async function suggestions() {
  const [ind, cust, ign, gre, ord] = await Promise.all([
    dbSelectAll<any>('lab_indents', {}, 'party_name,created_at'),
    dbSelectAll<any>('customers', {}, 'name'),
    dbSelectAll<any>('party_suggestion_ignores', {}, 'name_key'),
    dbSelectAll<any>('greige_entries', {}, 'party,created_at'),
    dbSelectAll<any>('orders', { status: 'neq.cancelled' }, 'party,created_at'),
  ])
  const error = ind.error || cust.error || ign.error
  if (error) return { error: noLabMasterTable(error), data: [] as any[] }
  const known = new Set<string>([...(cust.data || []).map((c: any) => partyKey(c.name)), ...(ign.data || []).map((x: any) => x.name_key)])
  type Row = { name: string; key: string; count: number; last_used: string; uses: { lab: number; greige: number; orders: number } }
  const map = new Map<string, Row>()
  const add = (raw: any, at: string, src: 'lab' | 'greige' | 'orders') => {
    const key = partyKey(raw)
    if (!key || known.has(key)) return
    let cur = map.get(key)
    if (!cur) { cur = { name: cleanName(raw), key, count: 0, last_used: at || '', uses: { lab: 0, greige: 0, orders: 0 } }; map.set(key, cur) }
    cur.count++; cur.uses[src]++
    if ((at || '') > cur.last_used) { cur.last_used = at; cur.name = cleanName(raw) }
  }
  for (const r of ind.data || []) add(r.party_name, r.created_at, 'lab')
  // Greige / orders: a table not there yet is skipped (the Lab list still shows)
  if (!gre.error) for (const r of gre.data || []) add(r.party, r.created_at, 'greige')
  if (!ord.error) for (const r of ord.data || []) add(r.party, r.created_at, 'orders')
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
    await auditLog({ action: 'create', entity_type: 'customer', entity_id: name, new_value: name, note: 'added from Parties not in Master' })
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
