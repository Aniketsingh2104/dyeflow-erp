// GET /api/fms/overview — FMS Overview: one row per process + batches not started,
// worked out with the FMS sheets' rules (lib/fmsOverview.ts). Restricted logins
// (User Management → data access) count only the batches of their own orders.
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbSelectAll } from '@/lib/supabase'
import { visibleOrderIds } from '@/lib/scopeServer'
import { todayIST } from '@/lib/istDate'
import { fmsOverview } from '@/lib/fmsOverview'

export async function GET(req: NextRequest) {
  const g = await guard(req, 'fms-overview', 'GET')
  if (g.deny) return g.deny
  const [procR, batR, ordR, planR, fltR, fobR, repR, mine] = await Promise.all([
    dbSelect<any>('process_list', { order: 'display_order.asc,name.asc' }, 'code,name,display_order,is_enabled'),
    dbSelectAll<any>('batches', {},
      'id,order_id,status,current_process,process_route,fms_enter_at,sent_at,updated_at,created_at,kg,is_faulty,batch_processes(process_code,status,done_at)'),
    dbSelectAll<any>('orders', {}, 'id,status,process_route'),
    dbSelectAll<any>('batch_date_plans', {}, '*'),
    dbSelectAll<any>('faulty_records', { or: '(status.is.null,status.eq.open)' }, 'process_code,status'),
    dbSelectAll<any>('fob_records', { or: '(status.is.null,status.in.(open,sent))' }, 'batch_id,process_code,status'),
    dbSelectAll<any>('repairing_orders', { status: 'eq.pending' }, 'batch_id'),
    visibleOrderIds(g.user?.scope || null),
  ])
  const err = procR.error || batR.error || ordR.error || planR.error
  if (err) return NextResponse.json({ ok: false, error: err }, { status: 500 })
  let batches = batR.data || []
  if (mine) batches = batches.filter((b: any) => mine.has(b.order_id))
  const out = fmsOverview({
    procs: procR.data || [], batches, orders: ordR.data || [], plans: planR.data || [],
    faulty: fltR.data || [], fob: fobR.data || [], repairPending: (repR.data || []).map((r: any) => r.batch_id).filter(Boolean),
    today: todayIST(), now: Date.now(),
  })
  return NextResponse.json({ ok: true, ...out })
}
