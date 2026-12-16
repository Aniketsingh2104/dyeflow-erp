import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { todayIST, daysUntil as daysUntilIST } from '@/lib/istDate'
import { dbSelect } from '@/lib/supabase'
import { FAULTY_PENDING_FILTER, FOB_PENDING_FILTER } from '@/lib/recordStatus'
import { isBatchFinished } from '@/lib/batchStatus'

// Builds a compact AI context string from live Supabase data.
// Equivalent to the old buildDbContext() but server-side, no localStorage.

function fmtDate(d: any) {
  if (!d) return '-'
  try { return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) }
  catch { return String(d) }
}

function today() {
  return new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
}

// days from today (India) to the date: 0 = due today, negative = overdue
function daysUntil(d: string): number {
  const n = daysUntilIST(d)
  return isNaN(n) ? 999 : n
}

export async function GET(req: NextRequest) {
  { const g = await guard(req, 'context', 'GET'); if (g.deny) return g.deny }
  try {
    const [ordersRes, batchesRes, machinesRes, supervisorsRes, faultyRes, fobRes, processesRes, plansRes] =
      await Promise.all([
        dbSelect('orders', { order: 'created_at.desc', limit: '200' },
          'id,order_number,party,article,color,qty_kg,qty_mtr,status,process_route,delivery_date,created_at,supervisors(name),machines(id,name)'),
        dbSelect('batches', { order: 'created_at.desc', limit: '500' },
          'id,batch_id,sub_prod_no,order_id,kg,status,current_process,is_faulty,created_at,machines(name)'),
        dbSelect('machines', { order: 'name.asc' },
          'id,name,capacity,status'),
        dbSelect('supervisors', { order: 'name.asc' },
          'id,name'),
        // Not closed yet = open or in repair (lib/recordStatus.ts)
        dbSelect('faulty_records', { status: FAULTY_PENDING_FILTER, order: 'created_at.desc', limit: '50' },
          'id,batch_id,order_number,party,faulty_type,faulty_kg,process_code,status,created_at'),
        dbSelect('fob_records', { status: FOB_PENDING_FILTER, order: 'created_at.desc', limit: '50' },
          'id,batch_id,order_number,party,fob_type,fob_kg,process_code,status,created_at'),
        dbSelect('process_list', { order: 'display_order.asc' },
          'id,code,name'),
        dbSelect('batch_date_plans', {}, 'batch_id,d_dispatch'),
      ])

    const orders     = ordersRes.data     || []
    const batches    = batchesRes.data    || []
    const machines   = machinesRes.data   || []
    const supervisors = supervisorsRes.data || []
    const faultyOpen = faultyRes.data     || []
    const fobOpen    = fobRes.data        || []
    const processes  = processesRes.data  || []

    // Build batch map by order_id
    const batchMap: Record<string, any[]> = {}
    for (const b of batches) {
      if (!batchMap[b.order_id]) batchMap[b.order_id] = []
      batchMap[b.order_id].push(b)
    }

    // Status counts
    const statusGroups: Record<string, number> = {}
    orders.forEach(o => { statusGroups[o.status || 'new'] = (statusGroups[o.status || 'new'] || 0) + 1 })

    // Overdue = a batch that isn't done is past its planned dispatch date
    // (batch_date_plans.d_dispatch), or the order's own delivery date has passed
    const todayStr = todayIST()
    const dispatchOf: Record<string, string> = {}
    for (const p of plansRes.data || []) if (p.d_dispatch) dispatchOf[p.batch_id] = String(p.d_dispatch).slice(0, 10)
    const overdue = orders.filter(o => {
      if (['done', 'new'].includes(o.status)) return false
      const d = String(o.delivery_date || '').slice(0, 10)
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d < todayStr) return true
      return (batchMap[o.id] || []).some((b: any) => !isBatchFinished(b) && dispatchOf[b.id] && dispatchOf[b.id] < todayStr)
    })

    // Active orders
    const activeOrders = orders.filter(o => !['done', 'cancelled'].includes(o.status)).slice(0, 50)

    // Machine loads
    const machineLoad: Record<string, { kg: number; count: number; orders: string[] }> = {}
    for (const b of batches) {
      if (isBatchFinished(b)) continue
      const mname = b.machines?.name || 'unknown'
      if (!machineLoad[mname]) machineLoad[mname] = { kg: 0, count: 0, orders: [] }
      machineLoad[mname].kg += parseFloat(b.kg) || 0
      machineLoad[mname].count++
    }

    const machineLines = machines.map(m => {
      const load = machineLoad[m.name] || { kg: 0, count: 0 }
      const pct  = m.capacity ? Math.min(100, Math.round((load.kg / m.capacity) * 100)) : 0
      return `  ${m.name}: cap:${m.capacity}kg loaded:${Math.round(load.kg)}kg(${pct}%) batches:${load.count} status:${m.status || 'idle'}`
    })

    // Supervisor loads
    const supLoad: Record<string, { inbox: number; active: number; done: number }> = {}
    for (const o of orders) {
      const sup = o.supervisors?.name || 'Unassigned'
      if (!supLoad[sup]) supLoad[sup] = { inbox: 0, active: 0, done: 0 }
      if (o.status === 'new' || o.status === 'pending') supLoad[sup].inbox++
      else if (['in-process','splitting','assigned'].includes(o.status)) supLoad[sup].active++
      else if (o.status === 'done') supLoad[sup].done++
    }

    const supLines = supervisors.map(s => {
      const l = supLoad[s.name] || { inbox: 0, active: 0, done: 0 }
      return `  ${s.name}: inbox:${l.inbox} active:${l.active} done:${l.done}`
    })

    // Order lines
    const orderLines = activeOrders.map(o => {
      const route = (o.process_route || []).join('→') || '?'
      const oBatches = batchMap[o.id] || []
      const batchStr = oBatches.length > 0
        ? oBatches.map(b => `${b.batch_id}(${b.kg}kg${b.current_process ? ',' + b.current_process : ''})`).join(' ')
        : 'not split'
      const faulty = oBatches.filter(b => b.is_faulty).length
      return `  ${o.order_number}:${o.party}|${o.article}|${o.color}|${o.qty_kg}kg|${o.status}|sup:${o.supervisors?.name || '-'}|machine:${o.machines?.name || '-'}|${route}|[${batchStr}]${faulty > 0 ? '|FAULTY:' + faulty : ''}`
    })

    const processLine = processes.map(p => `${p.code}(${p.name})`).join(', ')

    const full = `TODAY: ${today()}
=== DYEFLOW FACTORY ERP ===
STATS: orders:${orders.length}(done:${statusGroups['done'] || 0} active:${orders.filter(o => !['done', 'cancelled'].includes(o.status)).length}) batches:${batches.length} faulty:${faultyOpen.length}not-closed fob:${fobOpen.length}not-closed
STATUS: ${Object.entries(statusGroups).map(([s, n]) => `${s}:${n}`).join(' ')}
OVERDUE(${overdue.length}): ${overdue.slice(0, 15).map(o => o.order_number).join(' ') || 'none'}
PROCESSES: ${processLine || 'none'}

MACHINES(${machines.length}):
${machineLines.join('\n') || '  none'}

SUPERVISORS(${supervisors.length}):
${supLines.join('\n') || '  none'}

OPEN FAULTY(${faultyOpen.length}):
${faultyOpen.slice(0, 10).map(r => `  ${r.batch_id}|${r.order_number}|${r.party}|${r.faulty_type || '?'}|${r.status}`).join('\n') || '  none'}

OPEN FOB(${fobOpen.length}):
${fobOpen.slice(0, 10).map(r => `  ${r.batch_id}|${r.order_number}|${r.party}|${r.fob_type || '?'}|${r.status}`).join('\n') || '  none'}

ACTIVE ORDERS(${orders.filter(o => !['done', 'cancelled'].includes(o.status)).length} total, showing ${activeOrders.length} most recent):
${orderLines.join('\n') || '  none'}`.trim()

    const summary = `${orders.length} orders · ${batches.length} batches · ${machines.length} machines · ${faultyOpen.length} open faulty · ${fobOpen.length} open FOB`

    return NextResponse.json({ ok: true, full, summary, orderCount: orders.length, batchCount: batches.length })
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 })
  }
}
