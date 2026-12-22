// GET /api/batches/trace?q=… — Batch Trace. q = batch code or id, Sub Prod No.,
// order no., lot no., lab no. or challan no. One batch → its whole journey
// (lib/batchTrace.ts); several → { matches } to pick from. Restricted logins
// (User Management → data access) only find the batches of their own orders.
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect } from '@/lib/supabase'
import { visibleOrderIds } from '@/lib/scopeServer'
import { todayIST } from '@/lib/istDate'
import { traceSteps, traceHistory } from '@/lib/batchTrace'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const B_COLS = 'id,batch_id,sub_prod_no,order_id,machine_id,kg,mtr,taka,status,current_process,is_done,is_faulty,process_route,process_machine_map,date_calc_plan,' +
  'fms_enter_at,sent_at,reprocessed_to,created_at,batch_processes(process_code,status,done_at)'
const O_COLS = 'id,order_number,status,hold_reason,party,sub_party,article,color,lot_no,lab_no,challan_no,delivery_date,qty_kg,process_route,process_machines,supervisors(name)'
const MAX = 50

export async function GET(req: NextRequest) {
  const g = await guard(req, 'batches', 'GET')
  if (g.deny) return g.deny
  const q = (new URL(req.url).searchParams.get('q') || '').trim()
  if (q.length < 2) return NextResponse.json({ ok: false, error: 'Type at least 2 letters or digits.' }, { status: 400 })
  const mine = await visibleOrderIds(g.user?.scope || null)
  const ok = (b: any) => !mine || mine.has(b.order_id)
  const safe = q.replace(/[,()*%"\\]/g, ' ').trim()
  const like = `*${safe}*`

  // 1. the batch itself (id or exact code)
  let found: any[] = []
  { const { data } = await dbSelect<any>('batches', UUID.test(q) ? { id: `eq.${q}`, limit: '1' } : { batch_id: `ilike.${safe}`, limit: '2' }, B_COLS)
    found = (data || []).filter(ok) }
  // 2. else anything that matches: batch code / Sub Prod No., or its order's no. / lot / lab no. / challan
  if (!found.length && !UUID.test(q)) {
    const [bR, oR] = await Promise.all([
      dbSelect<any>('batches', { or: `(batch_id.ilike.${like},sub_prod_no.ilike.${like})`, order: 'created_at.desc', limit: String(MAX + 1) }, B_COLS),
      dbSelect<any>('orders', { or: `(order_number.ilike.${like},lot_no.ilike.${like},lab_no.ilike.${like},challan_no.ilike.${like})`, order: 'created_at.desc', limit: '40' }, 'id'),
    ])
    const seen = new Map<string, any>()
    for (const b of bR.data || []) seen.set(b.id, b)
    const oids = (oR.data || []).map((o: any) => o.id)
    if (oids.length) {
      const { data } = await dbSelect<any>('batches', { order_id: `in.(${oids.join(',')})`, order: 'batch_id.asc', limit: '300' }, B_COLS)
      for (const b of data || []) seen.set(b.id, b)
    }
    found = [...seen.values()].filter(ok)
  }
  if (!found.length) return NextResponse.json({ ok: false, error: `No batch found for "${q}".` }, { status: 404 })

  const { data: procs } = await dbSelect<any>('process_list', { limit: '200' }, 'code,name')
  const names: Record<string, string> = {}
  for (const p of procs || []) names[p.code] = p.name || p.code

  if (found.length > 1) {
    const ids = [...new Set(found.map(b => b.order_id).filter(Boolean))]
    const { data: os } = ids.length ? await dbSelect<any>('orders', { id: `in.(${ids.join(',')})`, limit: '500' }, 'id,order_number,party,sub_party,article,color,lot_no,lab_no') : { data: [] as any[] }
    const om = new Map((os || []).map((o: any) => [o.id, o]))
    return NextResponse.json({ ok: true, more: found.length > MAX, matches: found.slice(0, MAX).map(b => { const o: any = om.get(b.order_id) || {}
      return { batch_id: b.batch_id, sub_prod_no: b.sub_prod_no, kg: b.kg, status: b.is_faulty && b.status === 'in-process' ? 'faulty' : b.status,
        now: b.current_process ? (names[b.current_process] || b.current_process) : '', order_number: o.order_number || '', party: o.sub_party || o.party || '',
        article: o.article || '', color: o.color || '', lot_no: o.lot_no || '', lab_no: o.lab_no || '' } }) })
  }

  const b = found[0]
  const [oR, pR, mR, fR, fobR, sibR] = await Promise.all([
    dbSelect<any>('orders', { id: `eq.${b.order_id}`, limit: '1' }, O_COLS),
    dbSelect<any>('batch_date_plans', { batch_id: `eq.${b.id}`, limit: '1' }, '*'),
    dbSelect<any>('machines', { limit: '500' }, 'id,name'),
    dbSelect<any>('faulty_records', { batch_id: `eq.${b.id}`, order: 'created_at.asc', limit: '100' }, 'id,process_code,status,faulty_type,faulty_kg,notes,created_at'),
    dbSelect<any>('fob_records', { batch_id: `eq.${b.id}`, order: 'created_at.asc', limit: '100' }, 'id,process_code,status,fob_type,fob_kg,sent_at,approved_at,created_at'),
    dbSelect<any>('batches', { order_id: `eq.${b.order_id}`, order: 'batch_id.asc', limit: '300' }, 'id,batch_id,kg,status,current_process,is_faulty'),
  ])
  const o = oR.data?.[0] || {}
  const plan = pR.data?.[0] || null
  const mNames: Record<string, string> = {}
  for (const m of mR.data || []) mNames[m.id] = m.name
  const faulty = fR.data || [], fob = fobR.data || []
  const linkIds = [...faulty.map((r: any) => `faulty_id.eq.${r.id}`), ...fob.map((r: any) => `fob_id.eq.${r.id}`)]
  const [repR, audR] = await Promise.all([
    dbSelect<any>('repairing_orders', { or: `(batch_id.eq.${b.id}${linkIds.length ? ',' + linkIds.join(',') : ''})`, order: 'created_at.asc', limit: '100' },
      'id,status,repair_kg,reprocess_type,source_type,created_at'),
    dbSelect<any>('audit_log', { entity_id: `in.(${[b.id, b.batch_id, ...faulty.map((r: any) => r.id), ...fob.map((r: any) => r.id)].filter(Boolean).map(v => `"${String(v).replace(/"/g, '')}"`).join(',')})`,
      order: 'created_at.asc', limit: '500' }, 'created_at,action,old_value,new_value,note,username'),
  ])
  const dmy = (s?: string | null) => s ? `${String(s).slice(8, 10)}/${String(s).slice(5, 7)}/${String(s).slice(0, 4)}` : ''
  const pn = (c: any) => names[c] || c || '?'
  const events = [
    ...faulty.map((r: any) => ({ kind: 'faulty', href: '/faulty', at: r.created_at, title: `Faulty at ${pn(r.process_code)} — ${r.faulty_type || 'faulty'} · ${r.faulty_kg ?? '?'} kg`,
      sub: [r.status, r.notes].filter(Boolean).join(' · ') })),
    ...fob.map((r: any) => ({ kind: 'fob', href: '/fob', at: r.created_at, title: `FOB at ${pn(r.process_code)}${r.fob_type ? ' — ' + r.fob_type : ''} · ${r.fob_kg ?? '?'} kg`,
      sub: [r.status === 'repairing' ? 'in repair' : r.status, r.sent_at ? 'sent ' + dmy(r.sent_at) : '', r.approved_at ? 'approved ' + dmy(r.approved_at) : ''].filter(Boolean).join(' · ') })),
    ...(repR.data || []).map((r: any) => ({ kind: 'repair', href: '/repairing-order', at: r.created_at,
      title: `Repair order — ${r.repair_kg ?? '?'} kg (${r.reprocess_type || 'full'}, from ${r.source_type === 'fob' ? 'FOB' : r.source_type || 'faulty'})`, sub: r.status || '' })),
  ].sort((x, y) => String(x.at).localeCompare(String(y.at)))
  const base = String(b.batch_id || '').replace(/-R\d*$/, '')
  const others = (sibR.data || []).filter((x: any) => x.id !== b.id).map((x: any) => ({ batch_id: x.batch_id, kg: x.kg,
    status: x.is_faulty && x.status === 'in-process' ? 'faulty' : x.status, now: x.current_process ? pn(x.current_process) : '',
    rel: String(x.batch_id).startsWith(b.batch_id + '-R') ? 'repair batch of this one' : (base !== b.batch_id && x.batch_id === base) ? 'original batch' : '' }))

  const { batch_processes: _bp, process_machine_map: _pm, date_calc_plan: _dc, fms_enter_at: _fe, ...batch } = b
  return NextResponse.json({ ok: true, batch,
    order: { order_number: o.order_number, status: o.status, hold_reason: o.hold_reason, party: o.party, sub_party: o.sub_party, article: o.article, color: o.color,
      lot_no: o.lot_no, lab_no: o.lab_no, challan_no: o.challan_no, delivery_date: o.delivery_date, qty_kg: o.qty_kg, supervisor: o.supervisors?.name || '' },
    held: o.status === 'hold' || b.status === 'hold',
    plannedDispatch: plan?.d_dispatch || plan?.d_finaldispatch || null,
    steps: traceSteps(b, o, plan, names, mNames, todayIST()), events, others, history: traceHistory(audR.data || [], names) })
}
