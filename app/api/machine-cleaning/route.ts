// 🧹 Machine cleaning (machine sheet banner, section45)
//   GET ?machine_id=…   → { due: {date, state: 'today' | 'overdue'} | null, hours, logs: last 20 }
//   POST done {machine_id, due_date, last_plan_no} → the log row (one per machine per cleaning day)
//   POST undo {id}      → admin: take a wrong "Cleaning done" back
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbInsert, dbDelete, auditLog } from '@/lib/supabase'
import { loadHolidaySet } from '@/lib/holidays'
import { cleaningPlanFrom, latestCleaningDue } from '@/lib/workdays'
import { todayIST } from '@/lib/istDate'

const NEED_SQL = 'Run dyeflow-section45-machine-cleaning-hours.sql in the Supabase SQL Editor first.'
const missing = (e: string | null) => !!e && /machine_cleanings|cleaning_/.test(e)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function machineDue(machineId: string) {
  const [{ data: ms, error }, { data: fs }] = await Promise.all([
    dbSelect<any>('machines', { id: `eq.${machineId}`, limit: '1' }, 'id,name,cleaning_days,cleaning_hours'),
    dbSelect<any>('settings', { key: 'eq.factory', limit: '1' }, 'value'),
  ])
  if (error) return { error }
  const plan = cleaningPlanFrom(ms?.[0], fs?.[0]?.value)
  if (!plan) return { plan: null, due: null }
  const today = todayIST()
  const date = latestCleaningDue(plan, today, await loadHolidaySet(machineId))
  return { plan, due: date ? { date, state: date === today ? 'today' : 'overdue' } : null }
}

export async function GET(req: NextRequest) {
  const g = await guard(req, 'machine-cleaning', 'GET'); if (g.deny) return g.deny
  const id = new URL(req.url).searchParams.get('machine_id') || ''
  if (!UUID.test(id)) return NextResponse.json({ ok: false, error: 'machine_id required' }, { status: 400 })
  const d: any = await machineDue(id)
  if (d.error) return NextResponse.json({ ok: true, due: null, logs: [], setup: missing(d.error) ? NEED_SQL : undefined })
  const { data: logs, error } = await dbSelect<any>('machine_cleanings', { machine_id: `eq.${id}`, order: 'due_date.desc', limit: '20' },
    'id,due_date,done_at,done_by,last_plan_no,hours')
  if (error) return NextResponse.json({ ok: true, due: null, logs: [], setup: missing(error) ? NEED_SQL : undefined })
  const doneDue = d.due && (logs || []).some(l => String(l.due_date).slice(0, 10) === d.due.date)
  return NextResponse.json({ ok: true, hours: d.plan?.hours ?? null, days: d.plan?.days || [], due: doneDue ? null : d.due, logs: logs || [] })
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const { action } = body
  const g = await guard(req, 'machine-cleaning', action); if (g.deny) return g.deny
  const who = g.user?.username || null

  if (action === 'done') {
    const machineId = String(body.machine_id || '')
    if (!UUID.test(machineId)) return NextResponse.json({ ok: false, error: 'machine_id required' }, { status: 400 })
    const d: any = await machineDue(machineId)
    if (d.error) return NextResponse.json({ ok: false, error: missing(d.error) ? NEED_SQL : d.error }, { status: 500 })
    const due = /^\d{4}-\d{2}-\d{2}$/.test(String(body.due_date || '')) ? String(body.due_date) : d.due?.date
    if (!due) return NextResponse.json({ ok: false, error: 'No cleaning is due on this machine' }, { status: 400 })
    const last = parseInt(body.last_plan_no, 10)
    const { error } = await dbInsert('machine_cleanings', { machine_id: machineId, due_date: due, done_by: who,
      last_plan_no: last > 0 ? last : null, hours: d.plan?.hours ?? null })
    if (error) {
      if (/duplicate|unique/i.test(error)) return NextResponse.json({ ok: true, already: true })
      return NextResponse.json({ ok: false, error: missing(error) ? NEED_SQL : error }, { status: 500 })
    }
    await auditLog({ username: who || 'system', action: 'cleaning_done', entity_type: 'machine', entity_id: machineId, new_value: due })
    return NextResponse.json({ ok: true })
  }

  if (action === 'undo') {
    const id = String(body.id || '')
    if (!UUID.test(id)) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { error } = await dbDelete('machine_cleanings', { id })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ username: who || 'system', action: 'cleaning_undo', entity_type: 'machine_cleaning', entity_id: id })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
