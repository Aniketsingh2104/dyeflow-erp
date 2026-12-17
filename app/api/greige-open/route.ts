// Greige Open (Greige → Greige Open page, section44)
//   GET                    → every row with its batch + order details
//   GET ?ids=1             → just the batch ids already in Greige Open (First Process page)
//   POST add   {batch_ids} → batches sent from the First Process page (planned date =
//                            today + the working days of Factory Settings 'greigeOpen')
//   POST done  {id}        → ✓ Done (Actual = now)
//   POST undo  {id}        → admin: take a wrong Done back
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbSelectAll, dbSelectIn, dbUpdate, sb, auditLog } from '@/lib/supabase'
import { loadHolidaySet } from '@/lib/holidays'
import { addWorkingDays } from '@/lib/workdays'
import { todayIST } from '@/lib/istDate'

const NEED_SQL = 'Run dyeflow-section44-greige-open.sql in the Supabase SQL Editor first.'
const missing = (e: string | null) => !!e && /greige_open/.test(e)

export async function GET(req: NextRequest) {
  const g = await guard(req, 'greige-open', 'GET'); if (g.deny) return g.deny
  const { searchParams } = new URL(req.url)
  if (searchParams.get('ids') === '1') {
    const { data, error } = await dbSelectAll<any>('greige_open', { order: 'id.asc' }, 'batch_id')
    if (error) return NextResponse.json({ ok: true, data: [], setup: missing(error) || undefined })
    return NextResponse.json({ ok: true, data: (data || []).map(r => r.batch_id) })
  }
  const [{ data: rows, error }, { data: st }] = await Promise.all([
    dbSelectAll<any>('greige_open', { order: 'entered_at.desc,id.asc' }, 'id,batch_id,order_id,entered_at,entered_by,planned_date,done_at,done_by'),
    dbSelect<any>('settings', { key: 'eq.greigeOpen', limit: '1' }, 'value'),
  ])
  const days = Math.max(0, parseInt(st?.[0]?.value?.days ?? 1, 10) || 0)
  if (error) return NextResponse.json({ ok: true, data: [], days, setup: missing(error) ? NEED_SQL : undefined })
  const [{ data: bs }, { data: os }] = await Promise.all([
    dbSelectIn<any>('batches', 'id', (rows || []).map(r => r.batch_id), 'id,batch_id,sub_prod_no,kg,mtr,taka,status,current_process,process_route'),
    dbSelectIn<any>('orders', 'id', (rows || []).map(r => r.order_id),
      'id,order_number,party,sub_party,sales_person,article,blend,width,gsm,color,lab_no,lot_no,challan_no,type_of_finish,type_of_packing,remarks,process_route,status,supervisors(name)'),
  ])
  const bMap = Object.fromEntries((bs || []).map(b => [b.id, b])), oMap = Object.fromEntries((os || []).map(o => [o.id, o]))
  const sc = g.user?.scope
  const data = (rows || []).map(r => {
    const b = bMap[r.batch_id] || {}, o = oMap[r.order_id] || {}
    const route: string[] = (b.process_route?.length ? b.process_route : o.process_route) || []
    return { ...r, batch_no: b.batch_id || '', sub_prod_no: b.sub_prod_no || null, kg: b.kg ?? null, mtr: b.mtr ?? null, taka: b.taka ?? null,
      batch_status: b.status || '', current_process: b.current_process || null, first_process: route[0] || '',
      order_number: o.order_number || '', party: o.party || '', sub_party: o.sub_party || '', sales_person: o.sales_person || '',
      article: o.article || '', blend: o.blend || '', width: o.width || '', gsm: o.gsm || '', color: o.color || '', lab_no: o.lab_no || '',
      lot_no: o.lot_no || '', challan_no: o.challan_no || '', type_of_finish: o.type_of_finish || '', type_of_packing: o.type_of_packing || '',
      remarks: o.remarks || '', supervisor: o.supervisors?.name || '', order_status: o.status || '' }
  }).filter(r => !sc || !!r.order_number)
  return NextResponse.json({ ok: true, data, days })
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const { action } = body
  const g = await guard(req, 'greige-open', action); if (g.deny) return g.deny
  const who = g.user?.username || null

  if (action === 'add') {
    const ids: string[] = Array.isArray(body.batch_ids) ? [...new Set<string>(body.batch_ids.filter((x: any) => typeof x === 'string'))] : []
    if (!ids.length) return NextResponse.json({ ok: false, error: 'batch_ids required' }, { status: 400 })
    const [{ data: bs }, { data: st }, holidays] = await Promise.all([
      dbSelectIn<any>('batches', 'id', ids, 'id,batch_id,order_id,status'),
      dbSelect<any>('settings', { key: 'eq.greigeOpen', limit: '1' }, 'value'),
      loadHolidaySet(null),
    ])
    const days = Math.max(0, parseInt(st?.[0]?.value?.days ?? 1, 10) || 0)
    const planned = addWorkingDays(todayIST(), days, holidays)
    const now = new Date().toISOString()
    const rows = (bs || []).filter(b => !['reprocessed', 'written-off'].includes(b.status))
      .map(b => ({ batch_id: b.id, order_id: b.order_id, entered_at: now, entered_by: who, planned_date: planned }))
    if (!rows.length) return NextResponse.json({ ok: false, error: 'No batch found' }, { status: 404 })
    // a batch already in Greige Open is left as it is (batch_id is unique)
    const r = await sb<any[]>('/greige_open?on_conflict=batch_id', { method: 'POST', body: JSON.stringify(rows),
      headers: { Prefer: 'resolution=ignore-duplicates,return=representation' } })
    if (r.error) return NextResponse.json({ ok: false, error: missing(r.error) ? NEED_SQL : r.error }, { status: 500 })
    const added = Array.isArray(r.data) ? r.data.length : 0
    await auditLog({ action: 'greige_open', entity_type: 'batch', note: `${added} batch(es) sent to Greige Open: ${(bs || []).map(b => b.batch_id).join(', ').slice(0, 300)}` })
    return NextResponse.json({ ok: true, added, planned_date: planned })
  }

  if (action === 'done' || action === 'undo') {
    const { id } = body
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { data: cur, error: e1 } = await dbSelect<any>('greige_open', { id: `eq.${id}`, limit: '1' }, 'id,batch_id,done_at')
    if (e1) return NextResponse.json({ ok: false, error: missing(e1) ? NEED_SQL : e1 }, { status: 500 })
    const row = cur?.[0]
    if (!row) return NextResponse.json({ ok: false, error: 'Not found — refresh the page.' }, { status: 404 })
    if (action === 'done' && row.done_at) return NextResponse.json({ ok: false, error: 'Already done — refresh the page.', stale: true }, { status: 409 })
    if (action === 'undo' && !row.done_at) return NextResponse.json({ ok: false, error: 'It is not done.', stale: true }, { status: 409 })
    const patch = action === 'done' ? { done_at: new Date().toISOString(), done_by: who } : { done_at: null, done_by: null }
    const { error } = await dbUpdate('greige_open', { id }, patch)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: action === 'done' ? 'greige_open_done' : 'greige_open_undo', entity_type: 'batch', entity_id: row.batch_id })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
