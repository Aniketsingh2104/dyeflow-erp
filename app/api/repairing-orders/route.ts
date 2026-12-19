import { NextRequest, NextResponse } from 'next/server'
import { dbSelect, dbInsert, dbUpdate, dbSelectIn } from '@/lib/supabase'
import { deriveMachineMap } from '@/lib/machineMap'
import { canonicalCode } from '@/lib/processCodes'
import { refreshOrderStatus } from '@/lib/orderStatus'
import { guard } from '@/lib/access'
import { rpc, rpcFail } from '@/lib/rpc'
import { heldBatchMsg } from '@/lib/holdCheck'

// 'completed' is set only by Split / Full Split (df_repair_split)
const RO_STATUSES = ['pending', 'In Repair']

export async function GET(req: NextRequest) {
  const g = await guard(req, 'repairing-orders', 'GET')
  if (g.deny) return g.deny
  try {
    const { data: records, error } = await dbSelect('repairing_orders',
      { order: 'created_at.desc', limit: '1000' },
      'id,batch_id,order_id,faulty_id,fob_id,repair_kg,repair_mtr,repair_taka,process_route,status,notes,source_type,reprocess_type,created_at,updated_at'
    )
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })

    const batchIds = [...new Set((records || []).map((r: any) => r.batch_id).filter(Boolean))]
    const orderIds = [...new Set((records || []).map((r: any) => r.order_id).filter(Boolean))]
    const batchMap: Record<string, any> = {}
    const orderMap: Record<string, any> = {}

    if (batchIds.length) {
      const { data: batches } = await dbSelectIn('batches', 'id', batchIds, 'id,batch_id,sub_prod_no,kg,mtr,taka,status,current_process,machine_id,process_route,machines(id,name)'
      )
      for (const b of batches || []) batchMap[b.id] = b
    }

    if (orderIds.length) {
      const { data: orders } = await dbSelectIn('orders', 'id', orderIds, 'id,order_number,party,sub_party,article,blend,width,gsm,color,lab_no,lot_no,challan_no,type_of_finish,type_of_packing,supervisors(id,name)'
      )
      for (const o of orders || []) orderMap[o.id] = o
    }

    // the step where the fabric was marked Faulty / FOB
    const srcCode: Record<string, string> = {}
    for (const [tbl, key] of [['faulty_records', 'faulty_id'], ['fob_records', 'fob_id']] as const) {
      const ids = [...new Set((records || []).map((r: any) => r[key]).filter(Boolean))]
      if (!ids.length) continue
      const { data } = await dbSelectIn(tbl, 'id', ids, 'id,process_code')
      for (const x of (data || []) as any[]) srcCode[x.id] = x.process_code
    }

    const enriched = (records || []).map((r: any) => {
      const batch = batchMap[r.batch_id] || {}
      const order = orderMap[r.order_id] || {}
      // While the repair batch is still waiting, its route / machine are the ones
      // the supervisor assigned in the Repair Queue ('In Repair') — the route and
      // machine carried over from the original batch don't count ('pending' = none yet).
      const waiting = batch.status === 'repairing' && (r.status === 'pending' || r.status === 'In Repair')
      const assigned = waiting && r.status === 'In Repair'
      const route = waiting ? (assigned ? (batch.process_route || []) : []) : (r.process_route || batch.process_route || [])
      return {
        ...r,
        source_process:  srcCode[r.faulty_id || r.fob_id] || null,
        batch_current:   batch.current_process   || null,
        process_route:   route,
        batch_id_str:    batch.batch_id          || '-',
        batch_status:    batch.status            || null,   // 'repairing' = still waiting to be split
        sub_prod_no:     batch.sub_prod_no       || null,
        batch_kg:        batch.kg                ?? null,
        machine_id:      (waiting && !assigned) ? null : (batch.machine_id || null),
        batch_route:     route,
        machine:         (waiting && !assigned) ? '-' : (batch.machines?.name || '-'),
        order_number:    order.order_number      || '-',
        party:           order.party             || '-',
        sub_party:       order.sub_party         || '-',
        article:         order.article           || '-',
        blend:           order.blend             || '-',
        gsm:             order.gsm               || '-',
        color:           order.color             || '-',
        lab_no:          order.lab_no            || '-',
        challan_no:      order.challan_no        || '-',
        type_of_finish:  order.type_of_finish    || '-',
        type_of_packing: order.type_of_packing   || '-',
        supervisor:      order.supervisors?.name || '-',
      }
    })

    return NextResponse.json({ ok: true, data: enriched })
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const g = await guard(req, 'repairing-orders', body.action)
  if (g.deny) return g.deny
  const { action, id, ...payload } = body

  // ── Create ────────────────────────────────────────────────────────────────
  if (action === 'create') {
    const { data, error } = await dbInsert('repairing_orders', {
      faulty_id:      payload.faulty_id      || null,
      fob_id:         payload.fob_id         || null,
      order_id:       payload.order_id       || null,
      batch_id:       payload.batch_id       || null,
      repair_kg:      payload.repair_kg      || 0,
      repair_mtr:     payload.repair_mtr     || null,
      repair_taka:    payload.repair_taka    || null,
      process_route:  payload.process_route  || [],
      status:         payload.status         || 'pending',
      notes:          payload.notes          || null,
      source_type:    payload.source_type    || null,
      reprocess_type: payload.reprocess_type || null,
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, data })
  }

  // ── Update ────────────────────────────────────────────────────────────────
  if (action === 'update') {
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const patch: Record<string, any> = {}
    // the status follows Split / Undo reprocess — it is never set by hand
    if (payload.notes     !== undefined) patch.notes     = payload.notes
    if (payload.repair_kg !== undefined) patch.repair_kg = payload.repair_kg
    if (!Object.keys(patch).length) return NextResponse.json({ ok: true })
    const { error } = await dbUpdate('repairing_orders', { id }, patch)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // ── Split / Full Split a repair batch — one all-or-nothing database step
  // (df_repair_split). Used by the Repairing Order page AND the supervisor
  // Repair Queue.
  //   full_split → the repair batch itself becomes 'pending' (ready for numbering)
  //   split      → part 1 stays on the repair batch, parts 2..n become new
  //                batches <repairId>-S1, -S2 …  Total must equal the repair qty.
  // Every resulting batch gets fresh 'pending' process rows for its route and
  // its old schedule is cleared. A second click / stale page gets 409.
  if (action === 'split' || action === 'full_split') {
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    // Read the current route + machine only to work out each part's
    // machine map; the database function re-checks everything under a lock.
    const { data: roData } = await dbSelect('repairing_orders', { id: `eq.${id}`, limit: '1' }, 'id,batch_id,process_route,status')
    const ro = roData?.[0]
    if (!ro) return NextResponse.json({ ok: false, error: 'Repairing order not found' }, { status: 404 })
    // A repair batch is split only after its NEW process route and machine were assigned
    // (supervisor's Repair Queue → status 'In Repair'). The old route never carries over.
    if (ro.status === 'pending') return NextResponse.json({ ok: false,
      error: 'Assign the new process route and machine first (the supervisor\'s Repair Queue) — then split.' }, { status: 409 })
    { const held = await heldBatchMsg(ro.batch_id); if (held) return NextResponse.json({ ok: false, error: held }, { status: 409 }) }
    const { data: bData } = await dbSelect('batches', { id: `eq.${ro.batch_id}`, limit: '1' }, 'id,machine_id,process_route,process_machine_map')
    const batch = bData?.[0]
    if (!batch) return NextResponse.json({ ok: false, error: 'Repair batch not found' }, { status: 404 })

    const rawRoute: string[] = (payload.process_route?.length ? payload.process_route
      : batch.process_route?.length ? batch.process_route : ro.process_route) || []
    const route = rawRoute.map((c: string) => canonicalCode(c)).filter(Boolean)
    if (!route.length) return NextResponse.json({ ok: false, error: 'Assign a process route first.' }, { status: 400 })

    // machines picked per process when the route was assigned (Repair Queue)
    const assignedPm: Record<string, string[]> = {}
    if (batch.process_machine_map && typeof batch.process_machine_map === 'object')
      for (const [k, v] of Object.entries(batch.process_machine_map)) if (v) assignedPm[k] = [String(v)]
    const mapFor = (machine: string | null) =>
      machine === (batch.machine_id || null) ? deriveMachineMap(route, assignedPm, machine) : deriveMachineMap(route, null, machine)
    const rawParts: any[] = action === 'split' && Array.isArray(payload.parts) && payload.parts.length > 1 ? payload.parts : []
    const num = (v: any) => (v === undefined || v === null || v === '' || isNaN(Number(v)) ? null : Number(v))
    const parts = rawParts.map((p: any) => {
      const machine = p.machine_id || batch.machine_id || null
      return {
        kg: num(p.kg) ?? 0, mtr: num(p.mtr), taka: num(p.taka) === null ? null : Math.round(Number(p.taka)),
        machine_id: machine, map: mapFor(machine),
      }
    })
    if (!parts.length) {
      // full split: keep the repair batch's machine, fresh map for the route
      parts.push({ kg: 0, mtr: null, taka: null, machine_id: batch.machine_id || null,
                   map: mapFor(batch.machine_id || null) })
    }

    const r = await rpc<any>('df_repair_split', { p_repair: id, p_route: route, p_parts: parts })
    if (r.error) return rpcFail(r)
    await refreshOrderStatus(r.data?.order_id)   // keep orders.status in step
    return NextResponse.json({ ok: true, batches: r.data?.batches || [] })
  }

  // ── Delete / Rollback — one all-or-nothing database step (df_repair_rollback)
  // Only allowed while the repair batch is still waiting (status 'repairing').
  //   FULL    → batch renamed back (B2-R → B2) and returned to where it was:
  //             faulty source → status 'faulty'
  //             FOB source    → back 'in-process' at the FOB process (FOB reopened)
  //   PARTIAL → the separate repair batch (B2-R) stays as its OWN batch:
  //             faulty source → 'faulty' with the faulty record reopened on it
  //             FOB source    → 'in-process' at the FOB process, FOB reopened on it
  //             The original batch (B2) is never touched.
  if (action === 'delete') {
    // admin only (POLICY in lib/access.ts)
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { data: ro } = await dbSelect('repairing_orders', { id: `eq.${id}`, limit: '1' }, 'source_type')
    if (ro?.[0]?.source_type === 'reassign') return NextResponse.json({ ok: false,
      error: 'This batch was started again when its supervisor was re-assigned — it can\'t be rolled back. Split it here.' }, { status: 409 })
    const r = await rpc<any>('df_repair_rollback', { p_repair: id })
    if (r.error) return rpcFail(r)
    await refreshOrderStatus(r.data?.order_id)   // keep orders.status in step
    return NextResponse.json({ ok: true, reverted_batch_id: r.data?.reverted_batch_id, source_type: r.data?.source_type })
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
