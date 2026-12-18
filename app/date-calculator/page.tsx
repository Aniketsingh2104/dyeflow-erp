'use client'

// Date Calculator — every open batch's date for each step of its route.
//  • a numbered machine step keeps its machine-sheet date (Machine sheet → planned date)
//  • steps before it: back from it (never before today) · steps after it: forward
//  • a machine step without a number → no dates yet ("Waiting for machine number")
//  • no machine step → forward from the order date · repair batch → repair rule
//  • order on hold → no dates (removed by the server) · route changed → dates removed
//  • a machine date moved after Generate → "⚠ Needs update" with the reason; old dates
//    stay (crossed) until 🔄 Update · a date typed by hand is 🔒 locked and kept
// The plan itself: lib/datePlan.ts (planBatch / planReasons).

import { canonicalCode } from '@/lib/processCodes'
import { buildHolidaySet, sundayOffFrom } from '@/lib/workdays'
import { todayIST, ymdIST } from '@/lib/istDate'
import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { fetchProcessList } from '@/lib/processMap'
import { isBatchFinished } from '@/lib/batchStatus'
import { usePageEdit } from '@/components/PageGuard'
import { batchMachineMap } from '@/lib/machineMap'
import {
  isMachineStep, processDaysFrom, routeOf, stepDone, planBatch, planReasons, withFinal, addLoad,
  MachineStep, PlanSource, LoadMap, RepairRules,
} from '@/lib/datePlan'

// ── Types ─────────────────────────────────────────────────────────────────────
interface Row {
  uuid: string; batchId: string; subProd: string; party: string
  orderId: string; orderNumber: string; kg: number; color: string
  route: string[]                       // standard codes + Packing / Dispatch (Final Dispatch added by the plan)
  steps: MachineStep[]                  // machine steps with a machine
  done: string[]                        // steps already done
  doneAt: Record<string, string>        // … and the day each was done (when known)
  hold: boolean; repairStart: string; orderDate: string
  dates: Record<string, string>         // saved plan
  src: PlanSource | null                // what the saved plan was built from (section46)
  locks: Record<string, string>         // 🔒 typed dates
  generated: boolean
}
type Status = 'needs' | 'waiting' | 'planned' | 'update' | 'late' | 'hold' | 'skip'
interface View { st: Status; reasons: string[]; preview: Record<string, string>; late: boolean }
interface ProcessDuration { code: string; name: string; days: number; capacity?: number }

const DEFAULT_RULES: RepairRules = { repairMachineDays: 5, repairNoMachineDays: 3 }
const ALL_PROCS = ['C','S','H','D','S2','Rx','O','G','F','Co','Tu','Add','Lev','Rc','Fix','Wash','Dry','B','R','K','Qa','Packing','Dispatch','FinalDispatch']
const PNAMES: Record<string, string> = {
  C:'CBR',S:'SCQ',H:'Heat-Set',D:'Dyeing',S2:'SCQ2',Rx:'Relax',O:'Opener',G:'Ghanti',F:'Finish',Co:'Compactor',Tu:'Tubler',
  Add:'Addition',Lev:'Levelling',Rc:'RC',Fix:'Fixing',Wash:'Washing',Dry:'Dry',B:'Brushing',R:'Raising',K:'Kundi',
  Qa:'QA',Packing:'Packing',Dispatch:'Dispatch',FinalDispatch:'Final Dispatch',
}
const DATE_COLS: Record<string, string> = {
  C:'d_c',S:'d_s',H:'d_h',D:'d_d',S2:'d_s2',Rx:'d_rx',O:'d_o',G:'d_g',F:'d_f',Co:'d_co',Tu:'d_tu',Add:'d_add',Lev:'d_level',
  Rc:'d_rc',Fix:'d_fix',Wash:'d_wash',Dry:'d_dry',B:'d_b',R:'d_r',K:'d_k',Qa:'d_qa',Packing:'d_packing',Dispatch:'d_dispatch',FinalDispatch:'d_finaldispatch',
}
const TABS: [string, string][] = [['all', 'All'], ['needs', 'Needs dates'], ['waiting', 'Waiting for number'], ['planned', 'Planned'],
  ['update', 'Needs update'], ['late', 'Late'], ['hold', 'On hold'], ['repair', 'Repair']]
const WIDTHS_KEY = 'dc.widths.v1'
const COLS = [
  { key: 'ck', label: '', w: 34 },
  { key: 'batch', label: 'Batch', w: 150 },
  { key: 'color', label: 'Colour', w: 130 },
  { key: 'kg', label: 'Kg', w: 64 },
  { key: 'route', label: 'Process route', w: 190 },
  { key: 'machine', label: 'Machine', w: 150 },
  { key: 'plan', label: 'Plan (route steps)', w: 500 },
  { key: 'dispatch', label: 'Dispatch', w: 104 },
  { key: 'final', label: 'Final disp.', w: 84 },
  { key: 'status', label: 'Status', w: 210 },
]

// ── Date helpers ──────────────────────────────────────────────────────────────
const ddmm = (ymd: string) => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : ''
const ddmmyyyy = (ymd: string) => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}` : ''
const wkd = (ymd: string) => new Date(ymd + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })
/** dd/mm/yyyy (or dd/mm → this year) → yyyy-mm-dd; '' = empty; null = not a date */
const typedDate = (s: string): string | null => {
  const t = (s || '').trim()
  if (!t) return ''
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/)
  if (!m) { const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!iso) return null; m = [t, iso[3], iso[2], iso[1]] as any }
  const y = m![3] ? (m![3].length === 2 ? '20' + m![3] : m![3]) : todayIST().slice(0, 4)
  const ymd = `${y}-${m![2].padStart(2, '0')}-${m![1].padStart(2, '0')}`
  const d = new Date(ymd + 'T00:00:00Z')
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd ? ymd : null
}
const withTail = (route: string[]) => {
  const r = [...new Set(route.map(c => canonicalCode(c)).filter(Boolean))]
  for (const c of ['Packing', 'Dispatch']) if (!r.includes(c)) r.push(c)
  return r.filter(c => c !== 'FinalDispatch')
}

export default function DateCalculatorPage() {
  const { canEdit } = usePageEdit()
  const [rows, setRows] = useState<Row[]>([])
  const [durations, setDurations] = useState<ProcessDuration[]>([])
  const [holidays, setHolidays] = useState<any[]>([])
  const [sundayOff, setSundayOff] = useState(true)
  const [rules, setRules] = useState<RepairRules>(DEFAULT_RULES)
  const [names, setNames] = useState<Record<string, string>>(PNAMES)
  const [machName, setMachName] = useState<Record<string, string>>({})
  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  // look
  const [tab, setTab] = useState('all')
  const [search, setSearch] = useState('')
  const [machineF, setMachineF] = useState('')
  const [stepF, setStepF] = useState('')
  const pref = (k: string, d: boolean) => { try { const v = localStorage.getItem('dc.' + k); return v === null ? d : v === '1' } catch { return d } }
  const [wrap, setWrap] = useState<boolean>(() => pref('wrap', true))
  const [filterRow, setFilterRow] = useState(false)
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [hidden, setHidden] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem('dc.hidden') || '[]')) } catch { return new Set() } })
  const [colsMenu, setColsMenu] = useState(false)
  const [widths, setWidths] = useState<Record<string, number>>(() => { try { return JSON.parse(localStorage.getItem(WIDTHS_KEY) || '{}') || {} } catch { return {} } })
  const [resizing, setResizing] = useState<{ key: string; startX: number; startW: number } | null>(null)
  // 🔒 typing a date
  const [editing, setEditing] = useState<{ uuid: string; code: string; text: string } | null>(null)
  const skipBlur = useRef(false)   // Enter / Esc already handled the cell
  const startEdit = (e: { uuid: string; code: string; text: string }) => { skipBlur.current = false; setEditing(e) }
  // Process Days box
  const [showPD, setShowPD] = useState(false)
  const [tempDur, setTempDur] = useState<Record<string, { days: number; capacity: string }>>({})
  const [tempRules, setTempRules] = useState<RepairRules>(DEFAULT_RULES)

  useEffect(() => { const t = new URLSearchParams(window.location.search).get('tab'); if (t && TABS.some(([k]) => k === t)) setTab(t) }, [])
  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => setWidths(p => ({ ...p, [resizing.key]: Math.max(40, Math.round(resizing.startW + e.pageX - resizing.startX)) }))
    const onUp = () => { setResizing(null); setWidths(p => { try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(p)) } catch {} ; return p }) }
    document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'
    return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); document.body.style.cursor = ''; document.body.style.userSelect = '' }
  }, [resizing])
  useEffect(() => {
    if (!colsMenu) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'mousedown' && (e.target as HTMLElement | null)?.closest?.('.ord-colsmenu, .dc-colsbtn')) return
      setColsMenu(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [colsMenu])

  // ── Load ──────────────────────────────────────────────────────────────────
  const loadData = useCallback(async (quiet = false) => {
    if (!quiet) setLoadStatus('loading')
    try {
      const [oRes, bRes, dpRes, hRes, pdRes, procList, factoryRes, machRes, rulesRes, repairRes] = await Promise.all([
        fetch('/api/orders', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/batches', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/date-plans', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/setup/holidays', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/setup/settings?key=processDurations', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ value: [] })),
        fetchProcessList(),
        fetch('/api/setup/settings?key=factory', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ value: null })),
        fetch('/api/machines', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/setup/settings?key=dateRules', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ value: null })),
        fetch('/api/repairing-orders', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
      ])
      if (!bRes?.data || !oRes?.data) throw new Error(bRes?.error || oRes?.error || 'Not loaded')
      const rv = rulesRes?.value || {}
      setRules({
        repairMachineDays: Number(rv.repairMachineDays) > 0 ? Number(rv.repairMachineDays) : DEFAULT_RULES.repairMachineDays,
        repairNoMachineDays: Number(rv.repairNoMachineDays) > 0 ? Number(rv.repairNoMachineDays) : DEFAULT_RULES.repairNoMachineDays,
      })
      setSundayOff(sundayOffFrom(factoryRes?.value))
      setHolidays(hRes.data || [])
      setDurations(((pdRes?.value || []) as any[]).map(d => ({ ...d, code: canonicalCode(d.code) })))
      const nm: Record<string, string> = { ...PNAMES }
      for (const p of (procList || []) as any[]) if (p?.code) nm[canonicalCode(p.code)] = p.name || p.code
      setNames(nm)
      const mn: Record<string, string> = {}
      for (const m of (machRes?.data || []) as any[]) mn[m.id] = m.name
      setMachName(mn)

      // repair batches: the day each came out of Repairing (Split / Full Split)
      const splitAt: Record<string, string> = {}
      const repairPending = new Set<string>()
      for (const r of (repairRes?.data || []) as any[]) {
        if (r.status === 'pending' && r.batch_id) repairPending.add(r.batch_id)
        if (r.status !== 'completed' || !r.batch_id || !r.updated_at) continue
        if (!splitAt[r.batch_id] || r.updated_at > splitAt[r.batch_id]) splitAt[r.batch_id] = r.updated_at
      }
      const orders: Record<string, any> = {}
      for (const o of oRes.data as any[]) orders[o.id] = o
      const dps: Record<string, any> = {}
      for (const dp of (dpRes?.data || []) as any[]) dps[dp.batch_id] = dp
      const idByName: Record<string, string> = {}
      for (const b of bRes.data as any[]) idByName[b.batch_id] = b.id
      const repairStartOf = (b: any) => {
        const ts = splitAt[b.id] || splitAt[idByName[String(b.batch_id || '').replace(/-S\d+$/, '')] || '']
        return ts ? ymdIST(ts) : ''
      }

      const out: Row[] = []
      for (const b of bRes.data as any[]) {
        if (b.status === 'repairing' || repairPending.has(b.id) || isBatchFinished(b)) continue
        const o = orders[b.order_id] || {}
        const base = routeOf(b, o)
        if (!base.length) continue
        const route = withTail(base)
        const dp = dps[b.id] || {}
        const mmap = batchMachineMap(b, o)
        const byNum = b.date_calc_plan?.byProcess || {}, byDate = b.date_calc_plan?.byProcessDates || {}
        const done = route.filter(c => stepDone(b, base, c))
        const doneAt: Record<string, string> = {}
        for (const x of (b.batch_processes || []) as any[])
          if ((x.status === 'done' || x.status === 'fob') && x.done_at && done.includes(canonicalCode(x.process_code))) doneAt[canonicalCode(x.process_code)] = ymdIST(x.done_at)
        const steps: MachineStep[] = []
        for (const c of route) {
          if (!isMachineStep(c)) continue
          const mv = mmap[c] ?? Object.entries(mmap).find(([k]) => canonicalCode(k) === c)?.[1]
          const machine = Array.isArray(mv) ? mv[0] : mv
          if (!machine) continue
          let num = Number(byNum[c]) > 0 ? Number(byNum[c]) : null
          let date = (byDate[c] || '').slice(0, 10) || null
          // a machine step already done keeps the day it was done
          if (done.includes(c) && (!num || !date)) {
            const bp = (b.batch_processes || []).find((x: any) => canonicalCode(x.process_code) === c)
            num = num || -1; date = date || (bp?.done_at ? ymdIST(bp.done_at) : todayIST())
          }
          steps.push({ code: c, machine: String(machine), num, date })
        }
        const dates: Record<string, string> = {}
        for (const [c, col] of Object.entries(DATE_COLS)) if (dp[col]) dates[c] = String(dp[col]).slice(0, 10)
        out.push({
          uuid: b.id, batchId: b.batch_id || b.id, subProd: b.sub_prod_no || '', party: o.party || '',
          orderId: b.order_id || '', orderNumber: o.order_number || '', kg: parseFloat(b.kg) || 0, color: o.color || '',
          route, steps, done, doneAt,
          hold: o.status === 'hold' || b.status === 'hold',
          repairStart: repairStartOf(b), orderDate: o.created_at ? ymdIST(o.created_at) : '',
          dates, src: dp.plan_src || null, locks: dp.locks || {}, generated: !!dp.dc_generated_once,
        })
      }
      out.sort((a, c) => a.batchId.localeCompare(c.batchId, undefined, { numeric: true }))
      setRows(out)
      setLoadStatus('ready')
    } catch (err) {
      console.error('Date Calculator load error:', err)
      setLoadStatus('error')
    }
  }, [])
  useEffect(() => { loadData() }, [loadData])

  // ── The plan for each row (what Generate / Update would give) ─────────────
  const holidaySet = useMemo(() => buildHolidaySet(holidays, sundayOff), [holidays, sundayOff])
  const maps = useMemo(() => processDaysFrom(durations), [durations])
  const today = todayIST()
  const nameOf = useCallback((c: string) => names[c] || c, [names])
  const mName = useCallback((id: string) => machName[id] || 'a machine', [machName])
  // a machine step's date comes only from the machine sheet (hours per day) — never typed here
  const freeLocks = (r: Row) => Object.fromEntries(Object.entries(r.locks || {}).filter(([c]) => !isMachineStep(c)))
  const inputOf = (r: Row) => ({ route: r.route, machineSteps: r.steps, orderDate: r.orderDate, repairStart: r.repairStart, hold: r.hold, locks: freeLocks(r), done: r.doneAt })
  const views = useMemo(() => {
    const v = new Map<string, View>()
    for (const r of rows) {
      const p = planBatch(inputOf(r), r.kg, maps, holidaySet, today, rules, {})
      const saved = Object.values(r.dates).some(Boolean)
      let st: Status, reasons: string[] = []
      if (r.hold) st = 'hold'
      else if (p.status === 'skip') st = 'skip'
      else if (!saved) st = p.status === 'waiting' ? 'waiting' : 'needs'
      else {
        reasons = r.src ? planReasons(r.src, r.route, r.steps, nameOf, mName)
          // plans made before "Needs update" existed: compare the machine dates
          : r.steps.filter(s => s.num && s.date && r.dates[s.code] && r.dates[s.code] !== s.date && !r.locks[s.code])
              .map(s => `${nameOf(s.code)} date moved ${ddmm(r.dates[s.code])} → ${ddmm(s.date!)} (${mName(s.machine!)}${s.num! > 0 ? ' #' + s.num : ''})`)
              .concat(r.steps.some(s => !s.num || !s.date) ? r.steps.filter(s => !s.num || !s.date).map(s => `${nameOf(s.code)} number removed on ${mName(s.machine!)}`) : [])
        st = reasons.length ? 'update' : 'planned'
      }
      const disp = r.dates.Dispatch || ''
      const late = (st === 'planned' || st === 'update') && !!disp && disp < today && !r.done.includes('Dispatch')
      if (st === 'planned' && late) st = 'late'
      v.set(r.uuid, { st, reasons, preview: p.status === 'planned' ? p.dates : {}, late })
    }
    return v
  }, [rows, maps, holidaySet, today, rules, nameOf, mName])   // eslint-disable-line react-hooks/exhaustive-deps
  const viewOf = (r: Row) => views.get(r.uuid)!

  // ── Save helpers ──────────────────────────────────────────────────────────
  const post = (url: string, body: any) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))

  // orders.planned_dates = per step the LATEST date over the order's batches
  const saveToOrders = async (changed: Row[], all: Row[]): Promise<{ updated: number; error: string }> => {
    const touched = new Set(changed.map(r => r.orderId).filter(Boolean))
    const plan: Record<string, Record<string, string>> = {}
    for (const r of all) {
      if (!touched.has(r.orderId)) continue
      const p = plan[r.orderId] ||= {}
      for (const [c, d] of Object.entries(r.dates)) if (d && (!p[c] || d > p[c])) p[c] = d
    }
    for (const p of Object.values(plan)) if (!p.Dispatch) { const l = Object.values(p).filter(Boolean).sort(); if (l.length) p.Dispatch = l[l.length - 1] }
    const updates = Object.entries(plan).filter(([, d]) => Object.keys(d).length).map(([id, planned_dates]) => ({ id, planned_dates }))
    if (!updates.length) return { updated: 0, error: '' }
    const res = await post('/api/orders', { action: 'update_planned_dates', updates })
    return res.ok ? { updated: updates.length, error: '' } : { updated: 0, error: res.error || 'Save failed' }
  }

  // Generate (rows without dates) / Update (rows to plan again): one bulk save, then the orders
  const planAndSave = async (target: Row[], what: 'Generated' | 'Updated') => {
    if (!target.length || busy) return
    setBusy(what === 'Generated' ? 'Generating…' : 'Updating…'); setNotice(null)
    try {
      const ids = new Set(target.map(r => r.uuid))
      // capacity: the plans that stay as they are count first
      const load: LoadMap = {}
      for (const r of rows) if (!ids.has(r.uuid) && Object.values(r.dates).some(Boolean)) addLoad(load, r.dates, r.kg)
      const firstDay = (r: Row) => r.steps.map(s => s.date || '').filter(Boolean).sort()[0] || r.repairStart || r.orderDate || '9999'
      const order = [...target].sort((a, c) => firstDay(a).localeCompare(firstDay(c)) || a.batchId.localeCompare(c.batchId, undefined, { numeric: true }))
      const next: Row[] = []
      let planned = 0, cleared = 0
      for (const r of order) {
        const p = planBatch(inputOf(r), r.kg, maps, holidaySet, today, rules, load)
        if (p.status === 'planned') { planned++; next.push({ ...r, dates: p.dates, src: p.src, generated: true }) }
        else { cleared++; next.push({ ...r, dates: {}, src: null, generated: false }) }
      }
      const res = await post('/api/date-plans', { action: 'bulk_upsert', rows: next.map(r => ({
        batch_id: r.uuid, batch_id_str: r.batchId, dates: r.dates, plan_src: r.src, locks: r.locks,
        dc_generated_once: r.generated, dc_regenerate: false, pushed: false })) })
      if (!res.ok) { setNotice({ kind: 'err', text: `${what === 'Generated' ? 'Generate' : 'Update'} NOT saved: ${res.error || 'Unknown error'} — nothing changed.` }); return }
      const byId = new Map(next.map(r => [r.uuid, r]))
      const all = rows.map(r => byId.get(r.uuid) || r)
      setRows(all)
      setTicked(new Set())
      const ord = await saveToOrders(next, all)
      setNotice({ kind: ord.error || res.warn ? 'err' : 'ok', text: `✓ ${what}: ${planned} batch${planned === 1 ? '' : 'es'}`
        + (cleared ? ` · ${cleared} without dates (waiting for a machine number / on hold)` : '')
        + (ord.error ? ` · ⚠ orders' planned dates not saved: ${ord.error}` : ord.updated ? ` · ${ord.updated} order${ord.updated === 1 ? '' : 's'} updated` : '')
        + (res.warn ? ` · ⚠ ${res.warn}` : '') })
    } finally { setBusy('') }
  }

  // 🔒 a typed date — kept by Generate / Update until unlocked
  const saveLock = async (r: Row, code: string, text: string) => {
    if (isMachineStep(code)) { setNotice({ kind: 'err', text: `${nameOf(code)} is a machine step — change its date on the machine sheet` }); return false }
    const ymd = typedDate(text)
    if (ymd === null) { setNotice({ kind: 'err', text: `${r.batchId} ${nameOf(code)}: "${text}" is not a date (dd/mm/yyyy) — not saved` }); return false }
    const locks = { ...r.locks }, dates = { ...r.dates }
    if (ymd) { locks[code] = ymd; dates[code] = ymd } else delete locks[code]
    const res = await post('/api/date-plans', { action: 'upsert', batch_id: r.uuid, batch_id_str: r.batchId, dates, locks, plan_src: r.src })
    if (!res.ok) { setNotice({ kind: 'err', text: `${r.batchId} not saved: ${res.error || 'Unknown error'}` }); return false }
    if (res.warn) setNotice({ kind: 'err', text: res.warn })
    const nr = { ...r, locks, dates }
    const all = rows.map(x => x.uuid === r.uuid ? nr : x)
    setRows(all)
    if (Object.values(dates).some(Boolean)) await saveToOrders([nr], all)
    return true
  }

  const clearTicked = async () => {
    const list = rows.filter(r => ticked.has(r.uuid))
    if (!list.length) return
    if (!confirm(`Clear the Date Calculator dates of ${list.length} batch(es)?\nMachine plan numbers stay. 🔒 locked dates are removed too.`)) return
    setBusy('Clearing…')
    const failed: string[] = []
    await Promise.all(list.map(async r => {
      const a = await post('/api/batches', { action: 'clear_dc_plan', id: r.uuid })
      if (!a.ok) { failed.push(`${r.batchId}: ${a.error}`); return }
      const b = await post('/api/date-plans', { action: 'clear', batch_id: r.uuid })
      if (!b.ok) failed.push(`${r.batchId}: ${b.error}`)
    }))
    setTicked(new Set()); setBusy('')
    await loadData(true)
    setNotice({ kind: failed.length ? 'err' : 'ok', text: `✓ Cleared ${list.length - failed.length} batch(es)` + (failed.length ? ` · ⚠ not cleared: ${failed.slice(0, 5).join(' · ')}` : '') })
  }

  const saveAllToOrders = async () => {
    setBusy('Saving…')
    const r = await saveToOrders(rows, rows)
    setBusy('')
    setNotice(r.error ? { kind: 'err', text: 'Orders not saved: ' + r.error } : { kind: 'ok', text: `✓ Planned dates saved to ${r.updated} orders` })
  }

  // ── Process Days box ──────────────────────────────────────────────────────
  const openPD = () => {
    const by: Record<string, ProcessDuration> = {}
    for (const d of durations) if (d.code) by[d.code] = d
    const t: Record<string, { days: number; capacity: string }> = {}
    for (const c of ALL_PROCS) t[c] = { days: by[c]?.days ?? 1, capacity: by[c]?.capacity ? String(by[c].capacity) : '' }
    setTempDur(t); setTempRules(rules); setShowPD(true)
  }
  const savePD = async () => {
    const list: ProcessDuration[] = ALL_PROCS.map(c => ({ code: c, name: nameOf(c), days: Math.max(1, tempDur[c]?.days || 1),
      capacity: tempDur[c]?.capacity ? parseFloat(tempDur[c].capacity) : undefined }))
    const a = await post('/api/setup/settings', { key: 'processDurations', value: list })
    if (!a.ok) { alert('Process Days NOT saved: ' + (a.error || 'Unknown error')); return }
    setDurations(list)
    const nr: RepairRules = {
      repairMachineDays: Math.max(1, Math.round(tempRules.repairMachineDays) || DEFAULT_RULES.repairMachineDays),
      repairNoMachineDays: Math.max(1, Math.round(tempRules.repairNoMachineDays) || DEFAULT_RULES.repairNoMachineDays),
    }
    const b = await post('/api/setup/settings', { key: 'dateRules', value: nr })
    if (!b.ok) { alert('Process Days saved, but the repair days were NOT saved: ' + (b.error || 'Unknown error')); return }
    setRules(nr); setShowPD(false)
    setNotice({ kind: 'ok', text: '✓ Process Days saved — 🔄 Update the planned batches to use them' })
  }

  // ── Render ────────────────────────────────────────────────────────────────
  if (loadStatus === 'loading') return (
    <div className="content" style={{ textAlign: 'center', padding: 80 }}>
      <div style={{ fontSize: 32, marginBottom: 12 }}>📅</div>
      <div style={{ fontSize: 14, color: 'var(--text-tertiary)' }}>Loading the Date Calculator…</div>
    </div>
  )
  if (loadStatus === 'error') return (
    <div className="content"><div className="card" style={{ textAlign: 'center', padding: 40 }}>
      <div style={{ fontSize: 32, marginBottom: 12 }}>⚠️</div>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--danger)' }}>Failed to load data</div>
      <button className="primary" style={{ marginTop: 16 }} onClick={() => loadData()}>Retry</button>
    </div></div>
  )

  const inTab = (r: Row, t: string) => {
    const v = viewOf(r)
    if (t === 'all') return v.st !== 'skip'
    if (t === 'repair') return !!r.repairStart && v.st !== 'skip'
    if (t === 'late') return v.st === 'late' || (v.st === 'update' && v.late)
    return v.st === t
  }
  const statusText = (r: Row) => {
    const v = viewOf(r)
    return v.st === 'needs' ? 'Needs dates' : v.st === 'waiting' ? 'Waiting for machine number' : v.st === 'planned' ? 'Planned'
      : v.st === 'update' ? 'Needs update ' + v.reasons.join(' ') : v.st === 'late' ? 'Late' : v.st === 'hold' ? 'On hold' : ''
  }
  const machineTxt = (r: Row) => r.steps.map(s => `${s.code} ${mName(s.machine!)}${s.num && s.num > 0 ? ' #' + s.num : ''}`).join(' ')
  const routeTxt = (r: Row) => r.route.map(nameOf).join(' / ')
  const q = search.trim().toLowerCase()
  const baseRows = rows.filter(r => {
    if (machineF && !r.steps.some(s => s.machine === machineF)) return false
    if (stepF && !r.route.includes(stepF)) return false
    if (q && ![r.batchId, r.subProd, r.party, r.color, r.orderNumber, machineTxt(r)].some(x => String(x || '').toLowerCase().includes(q))) return false
    for (const [k, val] of Object.entries(filters)) {
      const f = String(val || '').trim().toLowerCase()
      if (!f) continue
      const txt = k === 'batch' ? `${r.batchId} ${r.subProd} ${r.party}` : k === 'color' ? r.color : k === 'kg' ? String(r.kg)
        : k === 'route' ? routeTxt(r) : k === 'machine' ? machineTxt(r) : k === 'status' ? statusText(r)
        : k === 'dispatch' ? ddmmyyyy(r.dates.Dispatch || '') : k === 'final' ? ddmmyyyy(r.dates.FinalDispatch || '') : ''
      if (!txt.toLowerCase().includes(f)) return false
    }
    return true
  })
  const count = (t: string) => baseRows.filter(r => inTab(r, t)).length
  const shown = baseRows.filter(r => inTab(r, tab))
  const needRows = rows.filter(r => viewOf(r).st === 'needs')
  const updRows = rows.filter(r => viewOf(r).st === 'update')
  const tickedRows = rows.filter(r => ticked.has(r.uuid))
  const tickedPlannable = tickedRows.filter(r => !r.hold)
  const machinesInRows = [...new Set(rows.flatMap(r => r.steps.map(s => s.machine!)))].sort((a, b) => mName(a).localeCompare(mName(b), undefined, { numeric: true }))
  const stepsInRows = [...new Set(rows.flatMap(r => r.route))]
  const updMachines = [...new Set(updRows.flatMap(r => r.steps.filter(s => viewOf(r).reasons.some(x => x.startsWith(nameOf(s.code)))).map(s => mName(s.machine!))))]
  // collab group: same number on the same machine step
  const groupKey = new Map<string, number>()
  for (const r of rows) for (const s of r.steps) if (s.num && s.num > 0) { const k = `${s.machine}|${s.code}|${s.num}`; groupKey.set(k, (groupKey.get(k) || 0) + 1) }
  const hasDur = durations.some(d => (d.days || 1) !== 1 || (d.capacity || 0) > 0)
  const visCols = COLS.filter(c => !hidden.has(c.key))
  const colW = (c: { key: string; w: number }) => widths[c.key] || c.w
  const tableW = visCols.reduce((t, c) => t + colW(c), 0)
  const allTicked = shown.length > 0 && shown.every(r => ticked.has(r.uuid))
  const tick = (id: string, on: boolean) => setTicked(p => { const s = new Set(p); if (on) s.add(id); else s.delete(id); return s })

  const chip = (r: Row, code: string, v: View) => {
    const mach = r.steps.find(s => s.code === code)
    const saved = r.dates[code] || ''
    const fresh = v.preview[code] || ''
    const locked = !!r.locks[code] && !isMachineStep(code)
    const isDone = r.done.includes(code)
    const showSaved = v.st === 'planned' || v.st === 'late' || v.st === 'update'
    const date = showSaved ? saved : fresh
    const moved = v.st === 'update' && !!fresh && fresh !== saved
    const suggestion = v.st === 'needs'
    const isEdit = editing?.uuid === r.uuid && editing.code === code
    const base: React.CSSProperties = { display: 'inline-flex', flexDirection: 'column', alignItems: 'center', borderWidth: 1, borderStyle: 'solid', borderRadius: 7,
      padding: '2px 7px', margin: '2px 0', lineHeight: 1.15, whiteSpace: 'nowrap', cursor: canEdit && v.st !== 'hold' ? 'pointer' : 'default' }
    const editable = canEdit && v.st !== 'hold' && !isMachineStep(code)
    base.cursor = editable || mach ? 'pointer' : 'default'
    const style: React.CSSProperties = locked ? { ...base, background: '#FEF3C7', borderColor: '#FCD34D', color: '#78350F', fontWeight: 700 }
      : mach ? { ...base, background: '#DBEAFE', borderColor: '#93C5FD', color: '#1E3A8A', fontWeight: 700 }
      : { ...base, background: '#F0FDF4', borderColor: '#BBF7D0', color: '#14532D' }
    if (suggestion) { style.borderStyle = 'dashed'; style.opacity = 0.75 }
    if (isDone) style.opacity = 0.55
    const label = (d: string) => mach || code === 'Dispatch' ? `${wkd(d)} ${ddmm(d)}` : ddmm(d)
    const title = locked ? `🔒 typed by hand — kept by Generate / Update (click to change; empty = unlock)`
      : mach ? `Machine-sheet date — ${mName(mach.machine!)}${mach.num && mach.num > 0 ? ' #' + mach.num : ''} · change it on the machine sheet (click to open)`
      : suggestion ? 'What ⚙ Generate will give' : canEdit ? 'Click to type a date (🔒 kept)' : undefined
    return (
      <span key={code} title={title} style={style}
        onClick={() => {
          if (mach) { window.open(`/machines/${mach.machine}`, '_blank'); return }
          if (editable && !isEdit) startEdit({ uuid: r.uuid, code, text: ddmmyyyy(r.locks[code] || saved || fresh) })
        }}>
        <span style={{ fontSize: 9.5, opacity: 0.8, fontWeight: 600 }}>{isDone ? '✓ ' : ''}{locked ? '🔒 ' : ''}{nameOf(code)}</span>
        {isEdit ? (
          <input autoFocus value={editing!.text} placeholder="dd/mm/yyyy" style={{ width: 86, fontSize: 12, padding: '1px 4px', border: '1px solid #93C5FD', borderRadius: 4 }}
            onClick={e => e.stopPropagation()}
            onChange={e => setEditing({ ...editing!, text: e.target.value })}
            onKeyDown={async e => {
              if (e.key === 'Escape') { skipBlur.current = true; setEditing(null) }
              if (e.key === 'Enter') { skipBlur.current = true; const ok = await saveLock(r, code, editing!.text); if (ok) setEditing(null); else skipBlur.current = false }
            }}
            onBlur={async () => {
              if (skipBlur.current) { skipBlur.current = false; return }
              const ed = editing; setEditing(null)
              if (ed && ed.text !== ddmmyyyy(r.locks[code] || saved || fresh)) await saveLock(r, code, ed.text)
            }} />
        ) : moved ? (
          <span style={{ fontSize: 12 }}><s style={{ opacity: 0.55, fontWeight: 400 }}>{ddmm(saved) || '—'}</s> {label(fresh)}</span>
        ) : (
          <span style={{ fontSize: 12 }}>{date ? label(date) : mach && !(mach.num && mach.date) ? '#?' : '—'}</span>
        )}
      </span>
    )
  }

  const statusCell = (r: Row, v: View) => {
    const firstWait = r.steps.find(s => !s.num || !s.date)
    switch (v.st) {
      case 'needs': return <><span className="spl-stg grey">Needs dates</span>
        <div className="ord-tiny" style={{ marginTop: 2 }}>{r.repairStart ? `🔁 repair · out of Repairing ${ddmm(r.repairStart)}` : r.steps.length ? 'from the machine date' : `from the order date ${ddmm(r.orderDate)}`}</div></>
      case 'waiting': return <><span className="spl-stg wait">⏳ Waiting for machine number</span>
        {firstWait && <div className="ord-tiny" style={{ marginTop: 2 }}>{nameOf(firstWait.code)} on <a href={`/machines/${firstWait.machine}`} style={{ color: 'var(--accent)' }}>{mName(firstWait.machine!)} →</a></div>}</>
      case 'update': return <><span className="spl-stg bad">⚠ Needs update</span>
        {v.reasons.slice(0, 3).map((x, i) => <div key={i} className="ord-tiny" style={{ marginTop: 2, color: '#991B1B' }}>{x}</div>)}
        {v.late && <div className="ord-tiny" style={{ color: '#991B1B' }}>dispatch {ddmm(r.dates.Dispatch)} passed</div>}</>
      case 'late': return <><span className="spl-stg bad">Late</span><div className="ord-tiny" style={{ marginTop: 2 }}>dispatch {ddmm(r.dates.Dispatch)} passed</div></>
      case 'hold': return <><span className="spl-stg grey">⏸ On hold</span><div className="ord-tiny" style={{ marginTop: 2 }}>dates removed — back when released</div></>
      case 'planned': {
        const n = Object.keys(freeLocks(r)).length
        return <><span className="spl-stg ok">✓ Planned</span>{n ? <div className="ord-tiny" style={{ marginTop: 2 }}>🔒 {n} date{n > 1 ? 's' : ''} typed</div> : null}
          {r.repairStart ? <div className="ord-tiny">🔁 repair</div> : null}</>
      }
      default: return null
    }
  }

  const cell = (c: { key: string }, r: Row) => {
    const v = viewOf(r)
    switch (c.key) {
      case 'ck': return <input type="checkbox" checked={ticked.has(r.uuid)} onChange={e => tick(r.uuid, e.target.checked)} />
      case 'batch': return <><b style={{ color: 'var(--accent)' }}>{r.batchId}</b>
        <div className="ord-tiny">{[r.subProd, r.party].filter(Boolean).join(' · ')}</div></>
      case 'color': return <b>{r.color || '—'}</b>
      case 'kg': return <b>{r.kg || '—'}</b>
      case 'route': return <span style={{ color: '#2563EB', fontWeight: 600, fontSize: 12 }}>{r.route.map(x => (r.done.includes(x) ? '✓' : '') + nameOf(x)).join(' / ')}</span>
      case 'machine': return r.steps.length ? <>{r.steps.map(s => (
        <div key={s.code} style={{ fontSize: 12 }}>{s.code} · {mName(s.machine!)} {s.num && s.num > 0 ? <b>#{s.num}</b> : s.num ? '✓' : <span style={{ color: '#B45309' }}>#?</span>}
          {s.num && s.num > 0 && (groupKey.get(`${s.machine}|${s.code}|${s.num}`) || 0) > 1 ? ' ⛓' : ''}</div>))}</> : <span className="ord-nil">no machine step</span>
      case 'plan': {
        const codes = withFinal(r.route).filter(x => x !== 'Dispatch' && x !== 'FinalDispatch')
        return <>{codes.map((x, i) => <React.Fragment key={x}>{i > 0 && <span style={{ color: '#CBD5E1', margin: '0 2px' }}>›</span>}{chip(r, x, v)}</React.Fragment>)}</>
      }
      case 'dispatch': case 'final': {
        const code = c.key === 'dispatch' ? 'Dispatch' : 'FinalDispatch'
        if (editing?.uuid === r.uuid && editing.code === code || r.locks[code]) return chip(r, code, v)
        const saved = r.dates[code] || '', fresh = v.preview[code] || ''
        const showSaved = v.st === 'planned' || v.st === 'late' || v.st === 'update'
        const d = showSaved ? saved : v.st === 'needs' ? fresh : ''
        if (!d) return <span className="ord-nil" style={{ cursor: canEdit && v.st !== 'hold' ? 'pointer' : 'default' }}
          onClick={() => { if (canEdit && v.st !== 'hold') startEdit({ uuid: r.uuid, code, text: '' }) }}>—</span>
        const late = code === 'Dispatch' && v.late
        const moved = v.st === 'update' && fresh && fresh !== saved
        const txt = code === 'Dispatch' ? `${wkd(d)} ${ddmm(d)}` : ddmm(d)
        return <span title={canEdit ? 'Click to type a date (🔒 kept)' : undefined} style={{ cursor: canEdit ? 'pointer' : 'default', color: late ? '#B91C1C' : undefined, opacity: v.st === 'needs' ? 0.7 : 1 }}
          onClick={() => { if (canEdit && v.st !== 'hold') startEdit({ uuid: r.uuid, code, text: ddmmyyyy(d) }) }}>
          {moved ? <><s style={{ opacity: 0.55 }}>{ddmm(saved)}</s> {code === 'Dispatch' ? <b>{wkd(fresh)} {ddmm(fresh)}</b> : ddmm(fresh)}</>
            : code === 'Dispatch' ? <b>{txt}</b> : txt}</span>
      }
      case 'status': return statusCell(r, v)
    }
    return null
  }

  return (
    <div className="content" style={{ height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: '12px 20px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 17, fontWeight: 800 }}>📅 Date Calculator</div>
        <span className="ord-tiny" style={{ fontSize: 12 }}>Machine step = machine-sheet date · steps before: back from it (not before today) · after: forward
          · {hasDur ? 'Process Days set' : 'Process Days: 1 day each, no capacity set'}</span>
      </div>
      <div className="ord-top"><div className="ord-tabs">
        {TABS.map(([k, l]) => (
          <button key={k} className={'ord-tab' + (tab === k ? ' cur' : '')} onClick={() => setTab(k)}><b>{count(k)}</b>{l}
            {(k === 'update' || k === 'late') && count(k) > 0 && <span className="ord-dot" />}</button>
        ))}
      </div></div>

      {updRows.length > 0 && (
        <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: 9, padding: '7px 12px', marginBottom: 8, fontSize: 13, color: '#991B1B', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <b>⚠ {updRows.length} batch{updRows.length === 1 ? ' needs' : 'es need'} new dates</b>
          <span>— {updMachines.length ? `${updMachines.slice(0, 3).join(', ')}${updMachines.length > 3 ? ` +${updMachines.length - 3}` : ''}: machine dates moved or numbers changed` : 'machine dates moved or the route changed'}. Old dates stay until you update.</span>
          {canEdit && <button className="ord-btn" disabled={!!busy} onClick={() => planAndSave(updRows, 'Updated')}
            style={{ marginLeft: 'auto', background: '#DC2626', borderColor: '#DC2626', color: '#fff', fontWeight: 700 }}>🔄 Update these {updRows.length}</button>}
        </div>
      )}
      {notice && (
        <div style={{ fontSize: 12.5, padding: '6px 12px', borderRadius: 8, marginBottom: 8, display: 'flex', gap: 10, alignItems: 'center',
          background: notice.kind === 'ok' ? '#DCFCE7' : '#FEE2E2', color: notice.kind === 'ok' ? '#166534' : '#991B1B' }}>
          <span style={{ flex: 1 }}>{notice.text}</span><button className="ord-btn" onClick={() => setNotice(null)}>✕</button>
        </div>
      )}

      <div className="ord-bar">
        <input className="ord-search" placeholder="Search batch, sub prod no, colour, party, machine…" value={search} onChange={e => setSearch(e.target.value)} style={{ width: 300 }} />
        <button className={'ord-btn' + (filterRow ? ' on' : '')} onClick={() => setFilterRow(v => !v)}>⏷ Filter{Object.values(filters).some(x => String(x || '').trim()) ? ' •' : ''}</button>
        <select className="ord-sel" value={machineF} onChange={e => setMachineF(e.target.value)}>
          <option value="">Machine: All</option>{machinesInRows.map(id => <option key={id} value={id}>{mName(id)}</option>)}</select>
        <select className="ord-sel" value={stepF} onChange={e => setStepF(e.target.value)}>
          <option value="">Step: All</option>{stepsInRows.map(c => <option key={c} value={c}>{nameOf(c)}</option>)}</select>
        <button className={'ord-btn' + (wrap ? ' on' : '')} onClick={() => { setWrap(!wrap); try { localStorage.setItem('dc.wrap', wrap ? '0' : '1') } catch {} }}>↵ Wrap text</button>
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn dc-colsbtn' + (colsMenu ? ' on' : '')} onClick={() => setColsMenu(v => !v)}>▦ Columns</button>
          {colsMenu && <div className="ord-colsmenu" style={{ left: 0, right: 'auto' }}>
            <div className="ord-mhead">Show columns</div>
            {COLS.filter(c => c.key !== 'ck').map(c => (
              <label key={c.key}><input type="checkbox" checked={!hidden.has(c.key)} onChange={e => setHidden(p => {
                const s = new Set(p); if (e.target.checked) s.delete(c.key); else s.add(c.key)
                try { localStorage.setItem('dc.hidden', JSON.stringify([...s])) } catch {}
                return s })} />{c.label}</label>))}
            <div className="ord-mhead" style={{ cursor: 'pointer', textTransform: 'none' }} onClick={() => { setWidths({}); try { localStorage.removeItem(WIDTHS_KEY) } catch {} }}>↺ Reset widths</div>
          </div>}
        </div>
        <span className="ord-meta"><b>{shown.length}</b> shown{ticked.size ? <> · <b>{ticked.size}</b> ticked</> : null}</span>
        {canEdit && <>
          <button className="ord-btn" disabled={!!busy || !needRows.length} onClick={() => planAndSave(needRows, 'Generated')}
            title="Give dates to every batch that has none and can have them (numbered, no machine step, or repair)"
            style={needRows.length ? { background: '#16A34A', borderColor: '#16A34A', color: '#fff', fontWeight: 700 } : { opacity: 0.55 }}>
            {busy && busy.startsWith('Generat') ? '⏳ ' + busy : `⚙ Generate dates (${needRows.length})`}</button>
          <button className="ord-btn" disabled={!!busy || !tickedPlannable.length} onClick={() => planAndSave(tickedPlannable, 'Updated')}
            title="Plan the ticked batches again (🔒 typed dates are kept)">🔄 Update ticked ({tickedPlannable.length})</button>
          <button className="ord-btn" onClick={openPD}>⏱ Process Days</button>
          <button className="ord-btn" disabled={!!busy} onClick={saveAllToOrders} title="Save every batch's dates to its order's planned dates again">⬇ Save to Orders</button>
          <button className="ord-btn" disabled={!!busy || !ticked.size} onClick={clearTicked}>✕ Clear ticked</button>
        </>}
        <button className="ord-btn" onClick={() => loadData(true)} title="Refresh">⟳</button>
      </div>

      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        <table className={'ord-grid mc-grid' + (wrap ? '' : ' mc-nowrap')} style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: tableW, minWidth: '100%' }}>
          <colgroup>{visCols.map(c => <col key={c.key} style={{ width: colW(c) }} />)}</colgroup>
          <thead>
            <tr className="h">
              {visCols.map(c => (
                <th key={c.key} className={c.key === 'status' ? 'stkR' : c.key === 'kg' ? 'num' : ''}>
                  {c.key === 'ck' ? <input type="checkbox" checked={allTicked} title="Tick all shown"
                    onChange={e => setTicked(p => { const s = new Set(p); for (const r of shown) { if (e.target.checked) s.add(r.uuid); else s.delete(r.uuid) } return s })} /> : c.label}
                  {c.key !== 'ck' && <div className="ord-rz" onMouseDown={e => { e.preventDefault(); e.stopPropagation(); setResizing({ key: c.key, startX: e.pageX, startW: colW(c) }) }} />}
                </th>
              ))}
            </tr>
            {filterRow && (
              <tr className="f">
                {visCols.map(c => (
                  <th key={'f-' + c.key} className={c.key === 'status' ? 'stkR' : ''}>
                    {!['ck', 'plan'].includes(c.key) && <input value={filters[c.key] || ''} placeholder="Filter…" onChange={e => setFilters(p => ({ ...p, [c.key]: e.target.value }))} />}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr><td colSpan={visCols.length} style={{ padding: 48, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 14 }}>
                {rows.length === 0 ? 'No open batches — split some orders first.' : 'Nothing here — try another tab or filter.'}</td></tr>
            ) : shown.map((r, i) => {
              const v = viewOf(r)
              return (
                <tr key={r.uuid} className={[v.st === 'hold' ? 'ord-hold' : '', i % 2 ? 'odd' : ''].filter(Boolean).join(' ')}
                  style={v.st === 'update' ? { boxShadow: 'inset 4px 0 0 #DC2626' } : undefined}>
                  {visCols.map(c => (
                    <td key={c.key} className={(c.key === 'status' ? 'stkR ' : '') + (c.key === 'kg' ? 'num ' : '') + (c.key === 'ck' ? 'ck' : '')}>{cell(c, r)}</td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="ord-legend" style={{ flexShrink: 0 }}>
        Blue = machine-sheet date (hours per day — change it on the machine sheet; click to open) · green = worked out · dashed = what ⚙ Generate will give · 🔒 = typed by hand, kept (click a date to type one; empty = unlock) · <s>crossed</s> = old date, 🔄 Update gives the new one · ✓ = step done · ⛓ = collab group · drag a column edge to resize
      </div>

      {showPD && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }} onClick={() => setShowPD(false)}>
          <div style={{ background: 'white', borderRadius: 8, padding: 24, maxWidth: 620, width: '90%', maxHeight: '85vh', overflow: 'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>⏱ Process Days & Capacity</h3>
              <button onClick={() => setShowPD(false)} style={{ border: 'none', background: 'none', fontSize: 20, cursor: 'pointer' }}>✕</button>
            </div>
            <div style={{ padding: '10px 14px', background: '#EFF6FF', borderRadius: 8, fontSize: 12, color: '#1D4ED8', marginBottom: 16 }}>
              💡 <strong>Days</strong> = how long this step takes before the next starts (also used on the machine sheet: when a batch can reach the machine).<br />
              <strong>Capacity</strong> = max kg a day. Empty = no limit.
            </div>
            <div style={{ padding: '10px 14px', border: '1px solid #FCD34D', background: '#FFFBEB', borderRadius: 8, fontSize: 12, marginBottom: 16 }}>
              <div style={{ fontWeight: 700, color: '#92400E', marginBottom: 6 }}>🔁 Repair batch delivery (after Faulty / FOB)</div>
              <div style={{ color: '#78350F', marginBottom: 8 }}>Dispatch = the day it comes out of Repairing (Split / Full Split) + these working days.</div>
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>Route uses a machine
                  <input type="number" min="1" step="1" value={tempRules.repairMachineDays} onChange={e => setTempRules(p => ({ ...p, repairMachineDays: parseInt(e.target.value) || 1 }))}
                    style={{ width: 60, padding: '4px 6px', border: '1px solid #D1D5DB', borderRadius: 4 }} /> days</label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>No machine
                  <input type="number" min="1" step="1" value={tempRules.repairNoMachineDays} onChange={e => setTempRules(p => ({ ...p, repairNoMachineDays: parseInt(e.target.value) || 1 }))}
                    style={{ width: 60, padding: '4px 6px', border: '1px solid #D1D5DB', borderRadius: 4 }} /> days</label>
              </div>
            </div>
            <div style={{ maxHeight: '55vh', overflow: 'auto', marginBottom: 16 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: '#F9FAFB', borderBottom: '2px solid #E5E7EB' }}>
                  {['Process', 'Name', 'Days', 'Capacity (kg/day)'].map(h => <th key={h} style={{ padding: '8px 10px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: '#6B7280' }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {ALL_PROCS.map(code => (
                    <tr key={code} style={{ borderBottom: '1px solid #E5E7EB' }}>
                      <td style={{ padding: '8px 10px', fontWeight: 700, color: '#2563EB' }}>{code}</td>
                      <td style={{ padding: '8px 10px', color: '#6B7280' }}>{nameOf(code)}</td>
                      <td style={{ padding: '8px 10px' }}><input type="number" min="1" step="1" value={tempDur[code]?.days || 1}
                        onChange={e => setTempDur(p => ({ ...p, [code]: { ...p[code], days: parseInt(e.target.value) || 1 } }))}
                        style={{ width: 70, padding: '4px 6px', border: '1px solid #D1D5DB', borderRadius: 4 }} /></td>
                      <td style={{ padding: '8px 10px' }}><input type="number" min="0" step="100" value={tempDur[code]?.capacity || ''} placeholder="e.g. 10000"
                        onChange={e => setTempDur(p => ({ ...p, [code]: { ...p[code], capacity: e.target.value } }))}
                        style={{ width: 120, padding: '4px 6px', border: '1px solid #BFDBFE', borderRadius: 4, background: '#EFF6FF' }} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="primary" onClick={savePD}>✓ Save Process Days</button>
              <button onClick={() => setShowPD(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
