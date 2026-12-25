/**
 * /api/snapshot — the factory snapshot the AI Assistant's lists run on
 * (lib/snapshotBuild.ts → lib/reportQueries.ts): open orders with their
 * batches inline (and ones closed in the last 90 days), FOB and faulty
 * records, machines, supervisors, process list. Restricted logins (User
 * Management → data access) get only their own orders.
 */
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect } from '@/lib/supabase'
import { visibleOrderIds } from '@/lib/scopeServer'
import { buildSnapshot } from '@/lib/snapshotBuild'

const sinceDays = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()

export async function GET(req: NextRequest) {
  const g = await guard(req, 'snapshot', 'GET'); if (g.deny) return g.deny
  try {
    const since90 = sinceDays(90), since180 = sinceDays(180)
    const [oRes, bRes, mRes, sRes, fobRes, faultyRes, pRes, dpRes, mine] = await Promise.all([
      dbSelect('orders', { order: 'created_at.desc', or: `(status.not.in.(done,cancelled),updated_at.gte.${since90})` },
        'id,order_number,party,article,color,qty_kg,status,supervisor_id,machine_id,process_route,planned_dates,hold_reason,created_at,supervisors(name),machines(name,capacity)'),
      dbSelect('batches', { order: 'created_at.asc', or: `(status.not.in.(done,written-off,reprocessed),updated_at.gte.${since90})` },
        'id,batch_id,sub_prod_no,order_id,kg,status,current_process,process_route,fms_enter_at,is_faulty,updated_at,machine_id,machines(name)'),
      dbSelect('machines', { order: 'name.asc' }, 'id,name,capacity,status,machine_type'),
      dbSelect('supervisors', { order: 'name.asc' }, 'id,name'),
      dbSelect('fob_records', { order: 'created_at.desc', or: `(status.in.(open,sent,repairing),created_at.gte.${since180})` }),
      dbSelect('faulty_records', { order: 'created_at.desc', or: `(status.in.(open,repairing),created_at.gte.${since180})` }),
      dbSelect('process_list', { order: 'display_order.asc', limit: '100' }, 'id,code,name,is_enabled,display_order,default_days'),
      dbSelect('batch_date_plans', {}, '*'),
      visibleOrderIds(g.user?.scope || null),
    ])
    const err = oRes.error || bRes.error || mRes.error || sRes.error || fobRes.error || faultyRes.error || pRes.error
    if (err) return NextResponse.json({ ok: false, error: err }, { status: 500 })
    const seen = (orderId: any) => !mine || (orderId && mine.has(orderId))
    const batches = ((bRes.data || []) as any[]).filter(b => seen(b.order_id))
    const batchOrder = new Map(((bRes.data || []) as any[]).map(b => [b.id, b.order_id]))
    const db = buildSnapshot({
      orders: ((oRes.data || []) as any[]).filter(o => seen(o.id)), batches,
      machines: (mRes.data || []) as any[], supervisors: (sRes.data || []) as any[],
      fob: ((fobRes.data || []) as any[]).filter(r => seen(r.order_id || batchOrder.get(r.batch_id))),
      faulty: ((faultyRes.data || []) as any[]).filter(r => seen(r.order_id || batchOrder.get(r.batch_id))),
      procs: (pRes.data || []) as any[], plans: (dpRes.data || []) as any[],
    })
    return NextResponse.json({ ok: true, db, meta: { orderCount: db.orders.length, batchCount: batches.length, generatedAt: new Date().toISOString() } })
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 })
  }
}
