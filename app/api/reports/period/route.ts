// GET /api/reports/period?from=YYYY-MM-DD&to=YYYY-MM-DD — the Reports page: what
// happened between two India dates (lib/periodReport.ts). Restricted logins
// (User Management → data access) get the numbers of their own orders only.
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbSelectAll } from '@/lib/supabase'
import { visibleOrderIds } from '@/lib/scopeServer'
import { ymdIST, addDaysYMD } from '@/lib/istDate'
import { periodReport } from '@/lib/periodReport'

const YMD = /^\d{4}-\d{2}-\d{2}$/
const fail = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

export async function GET(req: NextRequest) {
  const g = await guard(req, 'reports-period', 'GET')
  if (g.deny) return g.deny
  const q = new URL(req.url).searchParams
  const from = q.get('from') || '', to = q.get('to') || ''
  if (!YMD.test(from) || !YMD.test(to)) return fail('Pick a From and a To date.')
  if (from > to) return fail('The From date is after the To date.')
  // rows from the day before (UTC) onward; the exact India-date cut is made in lib/periodReport.ts
  const since = `gte.${addDaysYMD(from, -1)}T00:00:00Z`

  const [ordR, batR, stepR, fltR, fobR, procR, supR, mine] = await Promise.all([
    dbSelectAll<any>('orders', {}, 'id,party,qty_kg,status,supervisor_id,created_at'),
    dbSelectAll<any>('batches', {}, 'id,order_id,kg'),
    dbSelectAll<any>('batch_processes', { status: 'eq.done', done_at: since }, 'batch_id,process_code,status,done_at'),
    dbSelectAll<any>('faulty_records', { created_at: since }, 'order_id,process_code,faulty_type,faulty_kg,status,created_at'),
    dbSelectAll<any>('fob_records', { created_at: since }, 'order_id,process_code,fob_type,fob_kind,fob_kg,status,created_at'),
    dbSelect<any>('process_list', { order: 'display_order.asc,name.asc' }, 'code,name,display_order'),
    dbSelect<any>('supervisors', { order: 'name.asc' }, 'id,name'),
    visibleOrderIds(g.user?.scope || null),
  ])
  const err = ordR.error || batR.error || stepR.error || fltR.error || fobR.error || procR.error || supR.error
  if (err) return fail(err, 500)

  const seen = (orderId: any) => !mine || (orderId && mine.has(orderId))
  const batchOf = new Map((batR.data || []).map((b: any) => [b.id, b]))
  const steps = (stepR.data || []).map((s: any) => { const b: any = batchOf.get(s.batch_id)
    return { process_code: s.process_code, status: s.status, done_at: s.done_at, order_id: b?.order_id || null, kg: b?.kg } })

  const report = periodReport({
    from, to, ymd: ymdIST,
    orders: (ordR.data || []).filter((o: any) => seen(o.id)),
    steps: steps.filter(s => seen(s.order_id)),
    faulty: (fltR.data || []).filter((r: any) => seen(r.order_id)),
    fob: (fobR.data || []).filter((r: any) => seen(r.order_id)),
    procs: procR.data || [], supervisors: supR.data || [],
  })
  return NextResponse.json({ ok: true, report })
}
