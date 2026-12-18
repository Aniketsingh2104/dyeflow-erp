/**
 * lib/planNumbers.ts — machine sheet plan numbers on the server.
 *
 *  redateMachine   planned date of every numbered row on one machine
 *                  (lib/workdays.ts scheduleDates: hours per process — this
 *                  machine's own ⏱ Hours first, then Process Master — and
 *                  the machine's cleaning days / hours)
 *  joinCheck       may a waiting batch join a numbered group (collab top-up)?
 *  clearHeldPlans  an order put on Hold loses its plan numbers
 */
import { dbSelect, dbSelectAll, dbUpdate, sb } from '@/lib/supabase'
import { rpc } from '@/lib/rpc'
import { loadHolidaySet } from '@/lib/holidays'
import { scheduleDates, hoursSettingsFrom, cleaningPlanFrom } from '@/lib/workdays'
import { batchMachineMap } from '@/lib/machineMap'
import { isBatchFinished } from '@/lib/batchStatus'
import { todayIST } from '@/lib/istDate'
import { canonicalCode, anchorColFor, DATE_COL, runsAloneSet } from '@/lib/processCodes'
import { processDaysFrom, readyDate, stepDone, routeOf } from '@/lib/datePlan'

export interface PlanMachine {
  id: string; name?: string; capacity?: any; numbering_base_date?: string | null
  cleaning_days?: number[] | null; cleaning_hours?: any; hours_by_code?: Record<string, any> | null
}

const sameCode = (a: any, b: any) => !!a && !!b && canonicalCode(String(a)) === canonicalCode(String(b))

/** One machine with its numbering settings (works before section45 is run too). */
export async function loadPlanMachine(id: string): Promise<PlanMachine | null> {
  const r = await dbSelect('machines', { id: `eq.${id}`, limit: '1' },
    'id,name,capacity,numbering_base_date,cleaning_days,cleaning_hours,hours_by_code')
  if (!r.error) return (r.data?.[0] as PlanMachine) || null
  const r2 = await dbSelect('machines', { id: `eq.${id}`, limit: '1' }, 'id,name,capacity,numbering_base_date')
  return (r2.data?.[0] as PlanMachine) || null
}

// `changes` = numbers being set right now (num null = cleared) — they replace
// what is stored before the dates are worked out. Returns df_plan_set_many
// items: the changed rows with their new number + date, and every other
// numbered row with its (unchanged) number + new date (keep: true → only
// written if nobody renumbered it in the meantime).
export async function redateMachine(machine: PlanMachine,
  changes: { batch: string; code: string; num: number | null; keep?: boolean }[]) {
  const [holidaySet, bRes, oRes, pRes, fRes, pdRes] = await Promise.all([
    loadHolidaySet(machine.id),
    // every batch with a plan number; rows whose step is finished keep their
    // date and take no slot (planning starts today)
    dbSelectAll('batches', { date_calc_plan: 'not.is.null', order: 'created_at.asc' },
      'id,order_id,machine_id,process_route,process_machine_map,date_calc_plan,status,is_done,current_process,batch_processes(process_code,status)'),
    dbSelectAll('orders', {}, 'id,process_route,process_machines,created_at'),
    dbSelect('process_list', { limit: '500' }, 'code,hours_per_batch'),
    dbSelect('settings', { key: 'eq.factory', limit: '1' }, 'value'),
    dbSelect('settings', { key: 'eq.processDurations', limit: '1' }, 'value'),
  ])
  const factory = fRes.data?.[0]?.value
  const hs = hoursSettingsFrom(factory, pRes.data || [], machine.hours_by_code)
  const cleaning = cleaningPlanFrom(machine, factory)
  const oMap: Record<string, any> = {}
  for (const o of (oRes.data || []) as any[]) oMap[o.id] = o
  const changed = new Map<string, { num: number | null; keep?: boolean }>()
  for (const c of changes) changed.set(`${c.batch}|${c.code}`, { num: c.num, keep: c.keep })
  const today = todayIST()
  const { dayMap } = processDaysFrom(pdRes.data?.[0]?.value)
  const rows: { batch: string; code: string; num: number; keep?: boolean; finished?: boolean; ready?: string }[] = []
  for (const b of (bRes.data || []) as any[]) {
    const o = oMap[b.order_id] || {}
    const route = routeOf(b, o)
    const pm = batchMachineMap(b, o)
    const codes = Object.keys(pm).filter(c => pm[c] === machine.id)
    if (!codes.length && b.machine_id === machine.id && !Object.keys(pm).length && b.date_calc_plan?.byProcess)
      codes.push(...Object.keys(b.date_calc_plan.byProcess))
    for (const code of codes) {
      const key = `${b.id}|${code}`
      const ch = changed.get(key)
      const num = ch ? ch.num : parseInt(b.date_calc_plan?.byProcess?.[code], 10)
      if (ch) changed.delete(key)
      if (!num || num < 1) continue
      // this step finished on the machine (✓ Done / FOB / batch past it) → keeps its date, no slot
      const finished = isBatchFinished(b) || stepDone(b, route, code)
      rows.push({ batch: b.id, code, num, keep: ch ? ch.keep : true, finished: finished && !ch,
        ready: readyDate(b, o, code, dayMap, holidaySet, today).date })
    }
  }
  // changes for rows this query did not reach (e.g. a batch just moved here) are still numbered
  for (const [key, ch] of changed) { const [batch, code] = key.split('|'); if (ch.num) rows.push({ batch, code, num: ch.num, keep: ch.keep }) }
  const baseYMD = machine.numbering_base_date ? String(machine.numbering_base_date).slice(0, 10) : todayIST()
  // ready days (earlier steps still to do) and never before today — lib/workdays.ts
  const dates = scheduleDates(rows.filter(r => !r.finished), baseYMD, holidaySet, hs, cleaning, today)
  const out = rows.filter(r => !r.finished).map(({ finished: _f, ready: _r, ...r }) => ({ ...r, date: dates.get(r.num) || null }))
  // cleared numbers (num null) must still reach df_plan_set_many so the number is removed
  for (const c of changes) if (!c.num) out.push({ batch: c.batch, code: c.code, num: null as any, date: null, keep: false })
  return out
}

/**
 * Collab top-up: may `batch` join group `num` of process `code` on this machine?
 * Open while no batch of the group has started / finished that process (only
 * Done or Faulty are known — nobody marks loading), the new total stays within
 * Factory Settings → Max batch load % of the machine size, and the colour is
 * the same (admin may override the colour).
 */
export async function joinCheck(machine: PlanMachine, j: { batch: string; code: string; num: number },
  opts: { admin: boolean; anyColour?: boolean; extraKg?: number }): Promise<{ ok: true; kg: number } | { ok: false; error: string }> {
  const [bRes, fRes] = await Promise.all([
    dbSelectAll('batches', { date_calc_plan: 'not.is.null' },
      'id,batch_id,order_id,machine_id,kg,status,is_done,is_faulty,current_process,process_route,process_machine_map,date_calc_plan,batch_processes(process_code,status)'),
    dbSelect('settings', { key: 'eq.factory', limit: '1' }, 'value'),
  ])
  const { data: nb } = await dbSelect('batches', { id: `eq.${j.batch}`, limit: '1' },
    'id,batch_id,order_id,machine_id,kg,status,is_done,process_route,process_machine_map,date_calc_plan')
  const nbRow: any = nb?.[0]
  if (!nbRow) return { ok: false, error: 'Batch not found' }
  if (isBatchFinished(nbRow)) return { ok: false, error: `${nbRow.batch_id} is finished` }
  if (parseInt(nbRow.date_calc_plan?.byProcess?.[j.code], 10) > 0) return { ok: false, error: `${nbRow.batch_id} already has a number for ${j.code}` }
  const orderIds = new Set<string>([nbRow.order_id])
  const members = ((bRes.data || []) as any[]).filter(b => parseInt(b.date_calc_plan?.byProcess?.[j.code], 10) === j.num)
  for (const m of members) orderIds.add(m.order_id)
  const { data: orders } = await dbSelect('orders', { id: `in.(${[...orderIds].join(',')})` }, 'id,color,status,process_route,process_machines')
  const oMap: Record<string, any> = {}
  for (const o of (orders || []) as any[]) oMap[o.id] = o
  const onMachine = (b: any) => batchMachineMap(b, oMap[b.order_id] || {})[j.code] === machine.id
    || (b.machine_id === machine.id && !Object.keys(batchMachineMap(b, oMap[b.order_id] || {})).length)
  const group = members.filter(onMachine)
  if (!group.length) return { ok: false, error: `#${j.num} is not a ${j.code} number on ${machine.name || 'this machine'}` }
  if (!onMachine(nbRow)) return { ok: false, error: `${nbRow.batch_id} does not run ${j.code} on ${machine.name || 'this machine'}` }
  if (oMap[nbRow.order_id]?.status === 'hold') return { ok: false, error: `${nbRow.batch_id} is on hold` }
  const started = group.find(b => isBatchFinished(b) || (b.is_faulty && sameCode(b.current_process, j.code))
    || (b.batch_processes || []).some((bp: any) => sameCode(bp.process_code, j.code) && bp.status && bp.status !== 'pending'))
  if (started) return { ok: false, error: `#${j.num} is closed — ${started.batch_id} is already done or faulty at ${j.code}` }
  const colour = (o: any) => String(o?.color || '').trim().toUpperCase()
  const gColour = colour(oMap[group[0].order_id])
  if (colour(oMap[nbRow.order_id]) !== gColour && !(opts.admin && opts.anyColour))
    return { ok: false, error: `${nbRow.batch_id} is ${colour(oMap[nbRow.order_id]) || 'no colour'} — #${j.num} is ${gColour || 'no colour'} (only the same colour can join${opts.admin ? '' : '; an admin can override'})` }
  const pct = parseFloat(fRes.data?.[0]?.value?.maxLoadPct) || 80
  const cap = (parseFloat(machine.capacity) || 0) * pct / 100
  // extraKg = batches joining the same group earlier in this same save
  const total = group.reduce((t, b) => t + (parseFloat(b.kg) || 0), 0) + (opts.extraKg || 0) + (parseFloat(nbRow.kg) || 0)
  if (cap > 0 && total > cap + 1e-6)
    return { ok: false, error: `#${j.num} would be ${Math.round(total * 10) / 10} kg — over ${Math.round(cap)} kg (${pct} % of ${parseFloat(machine.capacity)} kg)` }
  return { ok: true, kg: parseFloat(nbRow.kg) || 0 }
}

/**
 * Hold: every plan number of the order's batches that is not Done at its
 * process is removed (the gap stays), the Date Calculator anchor of that
 * process too, and the machines involved are re-dated. Errors are only
 * logged — a failure here must never stop the Hold itself.
 */
export async function clearHeldPlans(orderId: string): Promise<number> {
  try {
    const [{ data: bs }, { data: os }] = await Promise.all([
      dbSelect('batches', { order_id: `eq.${orderId}`, date_calc_plan: 'not.is.null' },
        'id,order_id,machine_id,status,is_done,process_route,process_machine_map,date_calc_plan,batch_processes(process_code,status)'),
      dbSelect('orders', { id: `eq.${orderId}`, limit: '1' }, 'id,process_route,process_machines'),
    ])
    const o: any = os?.[0] || {}
    const byMachine = new Map<string, { batch: string; code: string; num: null }[]>()
    const anchors = new Map<string, Record<string, null>>()
    for (const b of (bs || []) as any[]) {
      if (isBatchFinished(b)) continue
      const pm = batchMachineMap(b, o)
      for (const [code, v] of Object.entries(b.date_calc_plan?.byProcess || {})) {
        if (!(parseInt(v as any, 10) > 0)) continue
        if ((b.batch_processes || []).some((bp: any) => sameCode(bp.process_code, code) && bp.status === 'done')) continue
        const mid = pm[code] || b.machine_id
        if (!mid) continue
        if (!byMachine.has(mid)) byMachine.set(mid, [])
        byMachine.get(mid)!.push({ batch: b.id, code, num: null })
        const col = anchorColFor(code)
        if (col) anchors.set(b.id, { ...(anchors.get(b.id) || {}), [col]: null })
      }
    }
    let cleared = 0
    for (const [mid, changes] of byMachine) {
      const machine = await loadPlanMachine(mid)
      if (!machine) continue
      const items = await redateMachine(machine, changes)
      const r = await rpc('df_plan_set_many', { p_items: items })
      if (r.error) console.error('[hold] plan numbers not cleared', mid, r.error)
      else cleared += changes.length
    }
    for (const [batchId, cols] of anchors) await dbUpdate('batch_date_plans', { batch_id: batchId }, cols)
    // Date Calculator: a held batch has no dates
    await clearDatePlans(await openBatchIds(orderId))
    return cleared
  } catch (e) {
    console.error('[hold] clearHeldPlans', e)
    return 0
  }
}

/**
 * Date Calculator: remove every date of these batches (Hold, route changed).
 * The rows stay; Generate plans them again by the rules. Errors are only
 * logged — this must never stop the Hold / route change itself.
 */
export async function clearDatePlans(batchIds: string[]): Promise<void> {
  const ids = [...new Set(batchIds.filter(Boolean))]
  if (!ids.length) return
  try {
    const row: Record<string, any> = { dc_generated_once: false, dc_regenerate: false, pushed: false, updated_at: new Date().toISOString() }
    for (const col of new Set(Object.values(DATE_COL))) row[col] = null
    const where = { batch_id: `in.(${ids.join(',')})` }
    const r = await sb('/batch_date_plans', { method: 'PATCH', body: JSON.stringify({ ...row, plan_src: null, locks: null }), params: where, headers: { Prefer: 'return=minimal' } })
    if (r.error && /plan_src|locks/.test(r.error)) {          // section46 not run yet
      await sb('/batch_date_plans', { method: 'PATCH', body: JSON.stringify(row), params: where, headers: { Prefer: 'return=minimal' } })
    } else if (r.error) console.error('[dates] not cleared', r.error)
  } catch (e) { console.error('[dates] clearDatePlans', e) }
}

/** every not-finished batch of an order */
export async function openBatchIds(orderId: string): Promise<string[]> {
  const { data } = await dbSelect('batches', { order_id: `eq.${orderId}` }, 'id,status,is_done')
  return ((data || []) as any[]).filter(b => !isBatchFinished(b)).map(b => b.id)
}

/** Process Master "Runs alone" steps (SCQ, SCQ2, Washing until section47 is run) */
export async function loadAloneCodes(): Promise<Set<string>> {
  const { data, error } = await dbSelect('process_list', {}, 'code,runs_alone')
  return runsAloneSet(error ? null : (data as any[]))
}

/**
 * A "runs alone" step never shares a number: '' = fine, else why not.
 * items = the numbers being saved now on this machine (num null = cleared).
 */
export async function aloneCheck(machine: PlanMachine, items: { batch: string; code: string; num: number | null }[],
  alone: Set<string>): Promise<string> {
  const mine = items.filter(i => i.num && i.num > 0 && alone.has(canonicalCode(i.code)))
  if (!mine.length) return ''
  const seen = new Map<string, string>()
  for (const i of mine) {
    const k = `${canonicalCode(i.code)}|${i.num}`
    if (seen.has(k) && seen.get(k) !== i.batch) return `${i.code} runs alone — #${i.num} can have only one batch`
    seen.set(k, i.batch)
  }
  const saving = new Set(items.map(i => `${i.batch}|${canonicalCode(i.code)}`))
  const { data: bs } = await dbSelectAll('batches', { date_calc_plan: 'not.is.null' },
    'id,batch_id,order_id,machine_id,status,is_done,process_route,process_machine_map,date_calc_plan')
  const others = ((bs || []) as any[]).filter(b => !isBatchFinished(b) && mine.some(i => !saving.has(`${b.id}|${canonicalCode(i.code)}`)
    && parseInt(b.date_calc_plan?.byProcess?.[i.code], 10) === i.num))
  if (!others.length) return ''
  const { data: orders } = await dbSelect('orders', { id: `in.(${[...new Set(others.map(b => b.order_id))].join(',')})` }, 'id,process_route,process_machines')
  const oMap: Record<string, any> = {}
  for (const o of (orders || []) as any[]) oMap[o.id] = o
  for (const i of mine) {
    const hit = others.find(b => b.id !== i.batch && parseInt(b.date_calc_plan?.byProcess?.[i.code], 10) === i.num
      && !saving.has(`${b.id}|${canonicalCode(i.code)}`)
      && (batchMachineMap(b, oMap[b.order_id] || {})[i.code] === machine.id
        || (b.machine_id === machine.id && !Object.keys(batchMachineMap(b, oMap[b.order_id] || {})).length)))
    if (hit) return `${i.code} runs alone — #${i.num} is already ${hit.batch_id} on ${machine.name || 'this machine'}`
  }
  return ''
}
