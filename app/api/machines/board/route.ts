// GET /api/machines/board — Machine Board (lib/machineBoard.ts). Restricted logins
// (User Management → data access) count only the batches of their own orders.
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelectAll } from '@/lib/supabase'
import { visibleOrderIds } from '@/lib/scopeServer'
import { todayIST } from '@/lib/istDate'
import { machineBoard } from '@/lib/machineBoard'

export async function GET(req: NextRequest) {
  const g = await guard(req, 'machines', 'GET')
  if (g.deny) return g.deny
  const [mR, bR, oR, rR, mine] = await Promise.all([
    dbSelectAll<any>('machines', {}, 'id,name,capacity,section,machine_type,is_active'),
    dbSelectAll<any>('batches', {}, 'id,batch_id,order_id,status,is_done,is_faulty,kg,machine_id,current_process,process_route,process_machine_map,date_calc_plan,batch_processes(process_code,status,done_at)'),
    dbSelectAll<any>('orders', {}, 'id,status,color,process_route,process_machines'),
    dbSelectAll<any>('repairing_orders', { status: 'eq.pending' }, 'batch_id'),
    visibleOrderIds(g.user?.scope || null),
  ])
  const err = mR.error || bR.error || oR.error
  if (err) return NextResponse.json({ ok: false, error: err }, { status: 500 })
  const batches = mine ? (bR.data || []).filter((b: any) => mine.has(b.order_id)) : (bR.data || [])
  const rows = machineBoard({ machines: mR.data || [], batches, orders: oR.data || [],
    repairPending: (rR.data || []).map((r: any) => r.batch_id).filter(Boolean), today: todayIST() })
  return NextResponse.json({ ok: true, rows })
}
