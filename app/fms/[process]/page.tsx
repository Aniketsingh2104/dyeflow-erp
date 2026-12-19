'use client'

// FMS sheet of one process (/fms/D, /fms/C …) — the batches running at this
// step, the ones coming next, and what was done / faulty / FOB here.
//  • Planned date = the Date Calculator's date for this step (nothing else).
//    "⚠ needs update" beside it = the machine-sheet date moved since Generate.
//  • Machine steps: rows sorted by machine, then machine-sheet number.
//  • Collab group (one number): one Done marks the whole group.
//  • Faulty / FOB buttons follow Process Master · a held order is locked.

import { SubProdCell } from '@/components/SubProd'
import { canonicalCode, sameCode, dateColFor } from '@/lib/processCodes'
import React, { useEffect, useState, useCallback } from 'react'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import { useParams, useRouter } from 'next/navigation'
import { getBatches, getOrders, markProcessDone, markBatchFaulty } from '@/lib/db'
import { collabBlockMessage, getCollabInfo } from '@/lib/collab'
import { getUrgency } from '@/lib/dateUrgency'
import { useIsMobile } from '@/lib/useIsMobile'
import MobileFmsSheet from '@/components/MobileFmsSheet'
import { usePageEdit } from '@/components/PageGuard'
import { batchMachineMap } from '@/lib/machineMap'
import { isBatchFinished } from '@/lib/batchStatus'
import { isMachineStep, routeOf, stepDone } from '@/lib/datePlan'
import { todayIST, ymdIST } from '@/lib/istDate'
import { loadColPrefs, saveColPrefs, clearColPrefs } from '@/lib/colPrefs'

// ── Helpers ───────────────────────────────────────────────────────────────────

function normalizeDate(d: any): Date | null {
  if (!d) return null
  if (typeof d === 'string' && /^\d{2}[\/\-]\d{2}[\/\-]\d{4}$/.test(d)) {
    const [a, b, y] = d.split(/[\/\-]/)
    const dt = new Date(+y, +b - 1, +a)
    return isNaN(dt.getTime()) ? null : dt
  }
  const dt = new Date(d)
  return isNaN(dt.getTime()) ? null : dt
}

function fmtDate(d: any): string {
  const dt = normalizeDate(d)
  if (!dt) return d ? String(d) : '-'
  return `${String(dt.getDate()).padStart(2,'0')}-${String(dt.getMonth()+1).padStart(2,'0')}-${dt.getFullYear()}`
}

function fmtDateTime(d: any): string {
  if (!d) return '-'
  const dt = new Date(d)
  if (isNaN(dt.getTime())) return String(d)
  return `${String(dt.getDate()).padStart(2,'0')}-${String(dt.getMonth()+1).padStart(2,'0')}-${dt.getFullYear()} ${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`
}

function delayMeta(planned: string, actual: string, now: Date): { text: string; late: boolean } {
  if (!planned) return { text: '-', late: false }
  const p = normalizeDate(planned)
  if (!p) return { text: '-', late: false }
  const deadline = new Date(p); deadline.setHours(23, 59, 59, 999)
  const compare  = actual ? (() => { const a = normalizeDate(actual); return a ? new Date(a.setHours(23,59,59,999)) : null })() : now
  if (!compare) return { text: '-', late: false }
  const diff = compare.getTime() - deadline.getTime()
  const abs  = Math.abs(diff)
  const d = Math.floor(abs / 86400000)
  const h = Math.floor((abs % 86400000) / 3600000)
  const m = Math.floor((abs % 3600000) / 60000)
  const sign = diff <= 0 ? '-' : '+'
  return { text: `${sign}${d}d ${h}h ${m}m`, late: diff > 0 }
}
const ddmm = (ymd: string) => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : ''

// ── Columns (every old column is still here — hidden ones under ▦ Columns) ─────

const DEFAULT_COLS = [
  { id: 'created_at',       label: 'ARRIVED',          visible: true,  width: 118 },
  { id: 'orderNo',          label: 'ORDER #',          visible: false, width: 120 },
  { id: 'batch_id',         label: 'BATCH',            visible: true,  width: 180 },
  { id: 'sub_prod_no',      label: 'SUB PROD NO.',     visible: false, width: 120 },
  { id: 'party',            label: 'PARTY',            visible: false, width: 150 },
  { id: 'sub_party',        label: 'SUB PARTY',        visible: false, width: 120 },
  { id: 'sales_person',     label: 'SALES PERSON',     visible: false, width: 130 },
  { id: 'article',          label: 'ARTICLE',          visible: false, width: 140 },
  { id: 'blend',            label: 'BLEND',            visible: false, width: 80  },
  { id: 'width',            label: 'WIDTH',            visible: false, width: 70  },
  { id: 'gsm',              label: 'GSM',              visible: false, width: 70  },
  { id: 'color',            label: 'COLOUR',           visible: true,  width: 140 },
  { id: 'lab_no',           label: 'LAB NO.',          visible: false, width: 100 },
  { id: 'lot_no',           label: 'LOT NO.',          visible: false, width: 100 },
  { id: 'challan_no',       label: 'CHALLAN NO.',      visible: false, width: 110 },
  { id: 'qty_kg',           label: 'KG',               visible: true,  width: 70  },
  { id: 'qty_mtr',          label: 'QTY (MTR)',        visible: false, width: 90  },
  { id: 'no_of_taka',       label: 'TAKA',             visible: false, width: 70  },
  { id: 'type_of_finish',   label: 'FINISH',           visible: false, width: 110 },
  { id: 'type_of_packing',  label: 'PACKING',          visible: false, width: 100 },
  { id: 'remarks',          label: 'REMARKS',          visible: false, width: 150 },
  { id: 'supervisor',       label: 'SUPERVISOR',       visible: false, width: 130 },
  { id: 'machine',          label: 'MACHINE · NO.',    visible: true,  width: 150 },
  { id: 'process_route',    label: 'PROCESS ROUTE',    visible: true,  width: 160 },
  { id: 'planned_date',     label: 'PLANNED DATE',     visible: true,  width: 120 },
  { id: 'actual_date',      label: 'ACTUAL DATE',      visible: true,  width: 120 },
  { id: 'delivery_date',    label: 'DELIVERY',         visible: true,  width: 100 },
  { id: 'time_delay',       label: 'DELAY',            visible: true,  width: 100 },
  { id: 'actions',          label: 'ACTIONS',          visible: true,  width: 300 },
]
type Col = typeof DEFAULT_COLS[number]
const TABS: [string, string][] = [['running', 'Running here'], ['coming', 'Coming next'], ['done', 'Done (7 days)'], ['fault', 'Faulty / FOB'], ['hold', 'On hold']]

export default function FmsProcessPage() {
  const params      = useParams()
  const router      = useRouter()
  const { canEdit } = usePageEdit()
  // Standard code from the URL, case-insensitive: /fms/add → 'Add', /fms/lev → 'Lev'
  const processCode = canonicalCode(decodeURIComponent(String(params?.process || '')))
  const machineStep = isMachineStep(processCode)

  const [rows,     setRows]     = useState<any[]>([])
  const isMobile = useIsMobile()
  const [allBatches, setAllBatches] = useState<any[]>([])
  const [loading,  setLoading]  = useState(true)
  const [search,   setSearch]   = useState('')
  const [now,      setNow]      = useState(new Date())
  const [procInfo, setProcInfo] = useState<{ name: string; names: Record<string, string>; allowFaulty: boolean; allowFob: boolean }>({ name: processCode, names: {}, allowFaulty: true, allowFob: true })
  // numbers on this step that are not done yet (machine → number → batch) — for the "out of order" warning
  const [openNums, setOpenNums] = useState<{ machine: string; num: number; id: string; batch: string }[]>([])
  // Columns: remembered per USER and per PROCESS sheet (lib/colPrefs.ts) — hiding
  // "Machine" on Heat-Set does not hide it on Dyeing, or for another user.
  const colPage = 'fms:' + processCode
  const defaultCols = (): Col[] => DEFAULT_COLS.map(c => c.id === 'machine' && !machineStep ? { ...c, visible: false } : c)
  const [cols,     setCols]     = useState<Col[]>(DEFAULT_COLS)
  useEffect(() => {
    const saved = loadColPrefs<Col[]>(colPage)
    if (!Array.isArray(saved)) { setCols(defaultCols()); return }
    // a column added later: put it in after its neighbour
    DEFAULT_COLS.forEach((c, i) => {
      if (saved.some(x => x.id === c.id)) return
      const after = i > 0 ? saved.findIndex(x => x.id === DEFAULT_COLS[i - 1].id) : -1
      saved.splice(after + 1, 0, c)
    })
    setCols(saved.filter(c => DEFAULT_COLS.some(d => d.id === c.id)).map(c => ({ ...c, label: DEFAULT_COLS.find(d => d.id === c.id)?.label || c.label })))
  }, [colPage])   // eslint-disable-line react-hooks/exhaustive-deps
  const [showCols, setShowCols] = useState(false)
  const [resizing, setResizing] = useState<{ id: string; startX: number; startW: number } | null>(null)
  // look
  const [tab, setTab] = useState('running')
  const pref = (k: string, d: boolean) => { try { const v = localStorage.getItem('fms.' + k); return v === null ? d : v === '1' } catch { return d } }
  const [wrap, setWrap] = useState<boolean>(() => pref('wrap', true))
  const [groupM, setGroupM] = useState<boolean>(() => pref('groupM', true))
  const setPref = (k: string, v: boolean, set: (v: boolean) => void) => { set(v); try { localStorage.setItem('fms.' + k, v ? '1' : '0') } catch {} }
  const [filterRow, setFilterRow] = useState(false)
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [machineF, setMachineF] = useState('')

  // Modals
  const [faultyModal, setFaultyModal] = useState<any>(null)
  const [faultyReason, setFaultyReason] = useState('')
  const [fobModal,     setFobModal]     = useState<any>(null)
  const [fobType,      setFobType]      = useState<'dyeing'|'rolling'>('dyeing')
  const [fobReason,    setFobReason]    = useState('')
  // FOB kind: Sample (the batch waits here) or 1 Taka (one taka runs on to Packing, the rest waits)
  const [fobKind,      setFobKind]      = useState<'sample'|'taka'>('sample')
  const [takaKg,       setTakaKg]       = useState('')
  const [takaMtr,      setTakaMtr]      = useState('')
  const [saving,       setSaving]       = useState(false)
  const [toast,        setToast]        = useState('')

  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(''), 3000) }

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => setCols(p => p.map(c => c.id === resizing.id ? { ...c, width: Math.max(50, Math.round(resizing.startW + e.pageX - resizing.startX)) } : c))
    const onUp = () => { setResizing(null); setCols(p => { saveColPrefs(colPage, p); return p }) }
    document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'
    return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); document.body.style.cursor = ''; document.body.style.userSelect = '' }
  }, [resizing])
  useEffect(() => {
    if (!showCols) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'mousedown' && (e.target as HTMLElement | null)?.closest?.('.ord-colsmenu, .fms-colsbtn')) return
      setShowCols(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [showCols])

  // ── Load ────────────────────────────────────────────────────────────────────

  // silent = auto-refresh: no spinner, rows update in place
  const loadRows = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [batchRes, orderRes, dpRes, fobRes, machRes, procRes, faultyRes] = await Promise.all([
        getBatches(),
        getOrders(),
        fetch('/api/date-plans', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/fob', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/machines', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/processes', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/faulty', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
      ])

      const batches: any[] = batchRes.data  || []
      const orders: any[]  = orderRes.data  || []
      setAllBatches(batches)  // full unfiltered list — needed for collab-partner cross-checks below
      const orderMap: Record<string, any> = {}
      for (const o of orders) orderMap[o.id] = o
      const machName: Record<string, string> = {}
      for (const m of (machRes.data || []) as any[]) machName[m.id] = m.name
      // Process Master: this step's name and its Faulty / FOB ticks
      const names: Record<string, string> = {}
      for (const p of (procRes.data || []) as any[]) names[canonicalCode(p.code)] = p.name || p.code
      const me = ((procRes.data || []) as any[]).find(p => sameCode(p.code, processCode))
      setProcInfo({ name: me?.name || processCode, names, allowFaulty: me ? me.allow_faulty !== false : true, allowFob: me ? me.allow_fob === true : true })

      // FOB map: batch UUID + process code → fob record
      const fobMap: Record<string, any> = {}
      for (const f of (fobRes.data || []) as any[]) fobMap[`${f.batch_uuid || f.batch_id}__${canonicalCode(f.process_code)}`] = f

      // open faulty record of a batch at a process
      const faultyMap: Record<string, any> = {}
      for (const f of (faultyRes.data || []) as any[]) if ((f.status || 'open') === 'open') faultyMap[`${f.batch_uuid || f.batch_id}__${canonicalCode(f.process_code)}`] = f

      const dpMap: Record<string, any> = {}
      for (const dp of (dpRes.data || []) as any[]) dpMap[dp.batch_id] = dp

      const here = (c: any) => sameCode(c, processCode)
      const today = todayIST()
      const open: { machine: string; num: number; id: string; batch: string }[] = []
      const enriched: any[] = []
      for (const b of batches) {
        const order = orderMap[b.order_id] || {}
        // the batch's own route (a repair batch has its own), else the order's
        const route: string[] = routeOf(b, order)
        const idx = route.findIndex(c => here(c))
        const bp = (b.batch_processes || []).find((p: any) => here(p.process_code))
        const bpStatus = bp?.status || 'pending'  // 'pending' | 'done' | 'faulty' | 'fob'
        // the machine of THIS step (not the batch's main machine) and its machine-sheet number
        const mmap = batchMachineMap(b, order)
        const stepMachine = String(mmap[processCode] || '') || ''
        const planNum = parseInt(b.date_calc_plan?.byProcess?.[processCode], 10) || 0
        const machDate = String(b.date_calc_plan?.byProcessDates?.[processCode] || '').slice(0, 10)
        if (idx >= 0 && planNum > 0 && stepMachine && !isBatchFinished(b) && b.status !== 'repairing' && !stepDone(b, route, processCode))
          open.push({ machine: stepMachine, num: planNum, id: b.id, batch: b.batch_id })

        const isActive   = here(b.current_process)
        const isDoneHere = bpStatus === 'done' || bpStatus === 'faulty' || bpStatus === 'fob'
        // left this step by Faulty / FOB (older rows without a step record). A batch that only
        // STARTED from here — a FOB taka, a repair batch — is not this sheet's row.
        const isLastHere = here(b.last_process) && idx >= 0 && !isActive
          && (!!b.is_faulty || ['faulty', 'reprocessed', 'written-off'].includes(String(b.status || '')))
        // Coming next: running at the step just before this one
        const isComing = !isActive && !isDoneHere && idx > 0 && b.status === 'in-process' && !b.is_faulty
          && sameCode(b.current_process, route[idx - 1])
        if (!isActive && !isDoneHere && !isLastHere && !isComing) continue

        const dp = dpMap[b.id] || {}
        const procColKey = dateColFor(processCode) || ''
        // Planned date: the Date Calculator's date for THIS step — nothing else
        const planned = procColKey && dp[procColKey] ? String(dp[procColKey]).slice(0, 10) : ''
        const dispatchDate = dp.d_dispatch ? String(dp.d_dispatch).slice(0, 10) : ''
        const actual   = bp?.done_at ? ymdIST(bp.done_at) : ''
        const fobRec   = fobMap[`${b.id}__${processCode}`]
        // a FOB counts on this row only while it is waiting for its decision, or when this step was
        // closed by it. A record that is "in repair" has moved to the repair batch (…-R): that batch
        // is a normal running batch here, with Done / Faulty / FOB.
        const hasFob   = (!!fobRec && ['open', 'sent'].includes(fobRec.status || 'open')) || bpStatus === 'fob'
        // FOB still waiting for its decision on the FOB page
        const fobOpen  = !!fobRec && ['open', 'sent'].includes(fobRec.status || 'open')
        const cur      = b.current_process ? (names[canonicalCode(b.current_process)] || b.current_process) : ''
        // what happened after Faulty / FOB here — shown in the Actions column
        const result: { text: string; cls: string; href?: string } | null =
            b.status === 'reprocessed' ? { text: `⟳ Reprocessed → ${b.reprocessed_to || 'repair'}`, cls: 'grey', href: '/repairing-order' }
          : b.status === 'written-off' ? { text: '✕ Written off', cls: 'grey', href: '/faulty' }
          : bpStatus === 'faulty' ? (faultyMap[`${b.id}__${processCode}`] ? { text: '⚠ Faulty · open', cls: 'bad', href: '/faulty' }
              : b.status === 'in-process' && cur ? { text: `Faulty → OK · now at ${cur}`, cls: 'ok' }
              : b.status === 'done' ? { text: 'Faulty → OK · completed', cls: 'ok' } : { text: '⚠ Faulty', cls: 'bad', href: '/faulty' })
          : fobOpen ? { text: `FOB · ${fobRec.status === 'sent' ? 'sent' : 'open'}`, cls: 'fob', href: '/fob' }
          : bpStatus === 'fob' ? { text: `✓ Done · FOB ${fobRec?.status === 'approved' ? 'approved' : 'closed'}${cur && !isActive ? ` → ${cur}` : ''}`, cls: 'ok', href: '/fob' }
          : null
        const fobClosed = bpStatus === 'fob' && !fobOpen && b.status !== 'reprocessed' && b.status !== 'written-off'
        const enterAt = (b.fms_enter_at && typeof b.fms_enter_at === 'object')
          ? (b.fms_enter_at[processCode] || Object.entries(b.fms_enter_at).find(([k]) => k.toUpperCase() === processCode.toUpperCase())?.[1])
          : null
        const held = order.status === 'hold' || b.status === 'hold'
        const cat = fobClosed || bpStatus === 'done' ? 'done'
          : bpStatus === 'faulty' || hasFob || (b.is_faulty && (isActive || isLastHere)) ? 'fault'
          : isActive ? (held ? 'hold' : 'running')
          : isComing ? (held ? 'hold' : 'coming')
          : 'fault'   // left this step by Faulty / FOB (last_process)

        enriched.push({
          ...b,
          cat, held, result,
          // no Date Calculator date for this step → Done / Faulty / FOB are locked
          noDate:          bpStatus === 'pending' && !planned && isActive,
          sentAt:          isComing ? '' : ((enterAt as string) || b.sent_at || b.updated_at || b.created_at || ''),
          nowAt:           b.current_process || '',
          orderNo:         order.order_number    || '-',
          party:           order.party           || '-',
          sub_party:       order.sub_party       || '-',
          sales_person:    order.sales_person    || '-',
          article:         order.article         || '-',
          color:           order.color           || '-',
          blend:           order.blend           || '-',
          width:           order.width           || '-',
          gsm:             order.gsm             || '-',
          lab_no:          order.lab_no          || '-',
          lot_no:          order.lot_no          || '-',
          challan_no:      order.challan_no      || '-',
          qty_mtr:         b.mtr || order.qty_mtr     || '-',
          no_of_taka:      b.taka || order.no_of_taka || '-',
          type_of_finish:  order.type_of_finish  || '-',
          type_of_packing: order.type_of_packing || '-',
          remarks:         order.remarks         || '-',
          supervisorName:  order.supervisors?.name || '-',
          stepMachine,
          machineName:     stepMachine ? (machName[stepMachine] || '-') : (machineStep ? (b.machines?.name || '-') : '-'),
          planNum,
          // the machine date moved since the Date Calculator made its date → press 🔄 Update there
          needsUpdate:     bpStatus === 'pending' && !!planned && planNum > 0 && !!machDate && machDate !== planned ? machDate : '',
          route,
          routeStr:        route.join('/'),
          plannedDate:     planned,
          actualDate:      actual,
          delivery_date:   dispatchDate || order.delivery_date || '-',
          isCompleted:     bpStatus === 'done' || bpStatus === 'faulty',
          bpStatus,
          hasFob,
          actualDateTime:  (fobClosed && fobRec?.approved_at) || bp?.done_at || '',
          isFaulty:        b.is_faulty,
          doneToday:       (bpStatus === 'done' && actual === today) || (fobClosed && !!fobRec?.approved_at && ymdIST(fobRec.approved_at) === today),
        })
      }

      // Machine step: machine, then machine-sheet number (the order the machine runs).
      // Other steps: planned date, then the time it arrived.
      enriched.sort((a, b) => machineStep
        ? String(a.machineName).localeCompare(String(b.machineName), undefined, { numeric: true })
          || ((a.planNum || 1e9) - (b.planNum || 1e9))
          || String(a.batch_id).localeCompare(String(b.batch_id), undefined, { numeric: true })
        : String(a.plannedDate || '9999').localeCompare(String(b.plannedDate || '9999'))
          || String(a.sentAt || '').localeCompare(String(b.sentAt || '')))

      setOpenNums(open)
      setRows(enriched)
    } finally {
      setLoading(false)
    }
  }, [processCode, machineStep])

  useEffect(() => {
    loadRows()
    const h = () => loadRows()
    window.addEventListener('dyeflow-db-updated', h)
    return () => window.removeEventListener('dyeflow-db-updated', h)
  }, [loadRows])
  useAutoRefresh(() => loadRows(true))

  const saveCols = (next: Col[]) => { setCols(next); saveColPrefs(colPage, next) }

  // ── Actions ─────────────────────────────────────────────────────────────────

  // the collab group of a row at this step (itself + partners), when all are here
  const groupOf = (row: any): any[] => {
    const info = getCollabInfo(row, processCode, allBatches)
    if (!info.hasCollab || !info.allArrived) return [row]
    const ids = new Set(info.partners.map(p => p.id))
    return [row, ...rows.filter(r => ids.has(r.id) && r.cat === 'running' && r.bpStatus === 'pending' && !r.hasFob)]
  }
  const heldMsg = (row: any) => `${row.batch_id} is on hold — release the order first.`
  const noDateMsg = (row: any) => `${row.batch_id} has no planned date for ${procInfo.name} — generate its dates in the Date Calculator first.`

  // Done — a collab group (one machine number) is marked together
  const handleDone = async (row: any) => {
    if (row.held) { alert(heldMsg(row)); return }
    if (row.noDate) { alert(noDateMsg(row)); return }
    const block = collabBlockMessage(row, processCode, allBatches)
    if (block) { alert(block); return }
    const group = groupOf(row)
    const undated = group.find(r => r.noDate)
    if (undated) { alert(noDateMsg(undated)); return }
    const heldOne = group.find(r => r.held)
    if (heldOne) { alert(heldMsg(heldOne)); return }
    // machine-sheet order: a lower number on the same machine is not done yet
    let warn = ''
    if (row.planNum > 0 && row.stepMachine) {
      const mine = new Set(group.map(r => r.id))
      const lower = openNums.filter(o => o.machine === row.stepMachine && o.num < row.planNum && !mine.has(o.id)).sort((a, b) => a.num - b.num)
      if (lower.length) warn = `⚠ #${lower[0].num} (${lower[0].batch})${lower.length > 1 ? ` and ${lower.length - 1} more before #${row.planNum}` : ''} ${lower.length > 1 ? 'are' : 'is'} not done yet on ${row.machineName}.\n\n`
    }
    const what = group.length > 1 ? `the collab group (${group.map(r => r.batch_id).join(', ')})` : row.batch_id
    if (!confirm(`${warn}Mark ${what} done in ${procInfo.name}?`)) return
    setSaving(true)
    try {
      const ok: string[] = []
      let next: string | null | undefined
      for (const r of group) {
        const { error, next_process } = await markProcessDone(r.id, r.current_process || processCode)
        if (error) { alert(`${r.batch_id} not marked: ${error}` + (ok.length ? `\n\nAlready marked: ${ok.join(', ')}` : '')); loadRows(); return }
        ok.push(r.batch_id); next = next_process
      }
      showToast(`✓ ${ok.join(', ')} ${next ? '→ ' + (procInfo.names[canonicalCode(next)] || next) : 'complete'}`)
      loadRows()
    } finally { setSaving(false) }
  }

  // ── Send back — the batch returns to its previous process ───────────────
  const handleRollback = async (row: any) => {
    if (!sameCode(row.current_process, processCode) || row.status !== 'in-process' || row.is_faulty) {
      alert(`${row.batch_id} is not running at ${processCode} any more — refresh the page.`)
      loadRows(); return
    }
    const block = collabBlockMessage(row, processCode, allBatches)
    if (block) { alert(block); return }
    const route: string[] = row.route || row.process_route || row.routeStr?.split('/') || []
    const currentIdx = route.findIndex((c: string) => sameCode(c, processCode))
    const prevProcess: string | null = currentIdx > 0 ? route[currentIdx - 1] : null
    const msg = prevProcess
      ? `Send ${row.batch_id} back from ${processCode} to ${prevProcess}?`
      : `Send ${row.batch_id} back from ${processCode} to the First Process page (pending)?`
    if (!confirm(msg)) return
    setSaving(true)
    try {
      const res = await fetch('/api/batches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rollback', batch_id: row.id, process_code: processCode }),
      }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!res.ok) { alert('Error: ' + res.error); loadRows(); return }
      const back = res.prev_process ?? null
      showToast(back ? `↩ ${row.batch_id} sent back to ${back}` : `↩ ${row.batch_id} returned to First Process page`)
      loadRows()
    } finally { setSaving(false) }
  }

  const handleFaulty = async () => {
    if (!faultyReason.trim() || !faultyModal) return
    setSaving(true)
    try {
      const row = faultyModal
      const { error } = await markBatchFaulty({
        batch_id:    row.id,
        order_id:    row.order_id,
        order_number: row.orderNo,
        party:        row.party,
        color:        row.color,
        faulty_type:  faultyReason,
        faulty_kg:    parseFloat(row.kg) || 0,
        process_code: processCode,
      })
      if (error) { alert('Error: ' + error); loadRows(); return }
      showToast(`✓ ${row.batch_id} marked faulty`)
      setFaultyModal(null); setFaultyReason('')
      loadRows()
    } finally { setSaving(false) }
  }

  const handleFob = async () => {
    if (!fobReason.trim() || !fobModal) return
    setSaving(true)
    try {
      const row = fobModal
      const fobRes = await fetch('/api/fob', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action:       'create',
          batch_id:     row.id,
          order_id:     row.order_id,
          order_number: row.orderNo,
          party:        row.party,
          fob_kg:       parseFloat(row.kg) || 0,
          process_code: processCode,
          fob_type:     fobType,
          fob_kind:     fobKind,
          taka_kg:      fobKind === 'taka' ? parseFloat(takaKg) || 0 : null,
          taka_mtr:     fobKind === 'taka' ? parseFloat(takaMtr) || null : null,
          notes:        fobReason,
        }),
      }).then(r => r.json())
      if (!fobRes.ok) { alert('Error: ' + fobRes.error); if (fobRes.stale) loadRows(); return }
      showToast(fobRes.taka_batch_id ? `✓ 1 Taka FOB: ${fobRes.taka_batch_id} runs on, the rest of ${row.batch_id} waits here` : `✓ FOB entry created for ${row.batch_id}`)
      setFobModal(null); setFobReason('')
      loadRows()
    } finally { setSaving(false) }
  }
  const openFaulty = (row: any) => {
    if (row.held) { alert(heldMsg(row)); return }
    if (row.noDate) { alert(noDateMsg(row)); return }
    const block = collabBlockMessage(row, processCode, allBatches); if (block) { alert(block); return }
    setFaultyModal(row); setFaultyReason('')
  }
  const openFob = (row: any) => {
    if (row.held) { alert(heldMsg(row)); return }
    if (row.noDate) { alert(noDateMsg(row)); return }
    const block = collabBlockMessage(row, processCode, allBatches); if (block) { alert(block); return }
    // 1 taka = batch kg ÷ taka count (can be corrected in the popup)
    const tk = parseInt(row.taka, 10) || 0, kg = parseFloat(row.kg) || 0, mt = parseFloat(row.mtr) || 0
    setTakaKg(tk > 1 && kg > 0 ? String(Math.round(kg / tk * 100) / 100) : '')
    setTakaMtr(tk > 1 && mt > 0 ? String(Math.round(mt / tk * 10) / 10) : '')
    setFobKind('sample')
    setFobModal(row); setFobType(processCode === 'Packing' ? 'rolling' : 'dyeing'); setFobReason('')
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  const visible = cols.filter(c => c.visible)
  const today = todayIST()
  const weekAgo = (() => { const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 7); return d.toISOString().slice(0, 10) })()
  const q = search.trim().toLowerCase()
  const statusText = (r: any) => r.cat === 'coming' ? `coming at ${r.nowAt}` : r.cat === 'hold' ? 'on hold' : r.result ? r.result.text : r.bpStatus === 'done' ? 'done' : r.bpStatus === 'faulty' || r.isFaulty ? 'faulty' : r.hasFob ? 'fob' : 'running'
  const textOf = (id: string, r: any): string => {
    switch (id) {
      case 'created_at': return r.sentAt ? fmtDateTime(r.sentAt) : ''
      case 'batch_id': return `${r.batch_id} ${r.sub_prod_no || ''} ${r.party}`
      case 'qty_kg': return String(r.kg ?? '')
      case 'supervisor': return r.supervisorName
      case 'machine': return `${r.machineName}${r.planNum ? ' #' + r.planNum : ''}`
      case 'process_route': return r.routeStr
      case 'planned_date': return r.plannedDate ? fmtDate(r.plannedDate) : 'no date'
      case 'actual_date': return r.actualDateTime ? fmtDateTime(r.actualDateTime) : ''
      case 'delivery_date': return r.delivery_date !== '-' ? fmtDate(r.delivery_date) : ''
      case 'actions': return statusText(r)
      default: return String(r[id] ?? '')
    }
  }
  const baseRows = rows.filter(r => {
    if (machineF && r.stepMachine !== machineF) return false
    if (q && ![r.batch_id, r.sub_prod_no, r.orderNo, r.party, r.color, r.article, r.machineName].some(v => String(v || '').toLowerCase().includes(q))) return false
    for (const [k, v] of Object.entries(filters)) {
      const f = String(v || '').trim().toLowerCase()
      if (f && !textOf(k, r).toLowerCase().includes(f)) return false
    }
    return true
  })
  // Done: the last 7 days — older ones by search
  const inTab = (r: any, t: string) => t === 'done' ? r.cat === 'done' && (!!q || !r.actualDate || r.actualDate >= weekAgo) : r.cat === t
  const count = (t: string) => baseRows.filter(r => inTab(r, t)).length
  const displayRows = baseRows.filter(r => inTab(r, tab))
  const running = rows.filter(r => r.cat === 'running')
  const isLate = (r: any) => r.bpStatus === 'pending' && getUrgency(r.plannedDate).status === 'overdue'
  const overdueCount = running.filter(isLate).length
  const dueSoonCount = running.filter(r => getUrgency(r.plannedDate).status === 'due_soon').length
  const kpis = { running: running.length, kg: Math.round(running.reduce((t, r) => t + (parseFloat(r.kg) || 0), 0)), late: overdueCount,
    coming: rows.filter(r => r.cat === 'coming').length, doneToday: rows.filter(r => r.doneToday).length }
  const machinesHere = [...new Map(rows.filter(r => r.stepMachine).map(r => [r.stepMachine, r.machineName])).entries()]
    .sort((a, b) => String(a[1]).localeCompare(String(b[1]), undefined, { numeric: true }))

  if (loading && rows.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>
      Loading {processCode}-FMS…
    </div>
  )

  const modals = (<>
      {faultyModal && (
        <div className="modal-overlay" onClick={() => setFaultyModal(null)}>
          <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Mark Batch as Faulty</span>
              <button className="small" onClick={() => setFaultyModal(null)}>✕</button>
            </div>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 8,
              padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>
              <strong style={{ color: 'var(--accent)' }}>{faultyModal.batch_id}</strong>
              <span style={{ color: 'var(--text-secondary)', marginLeft: 8 }}>
                {faultyModal.party} · {faultyModal.color} · {faultyModal.kg} Kg
              </span>
            </div>
            <div className="form-group" style={{ marginBottom: 14 }}>
              <label>Fault reason / remark *</label>
              <textarea value={faultyReason} rows={3} autoFocus
                placeholder="e.g. Shade variation, Crease mark, Uneven dyeing…"
                onChange={e => setFaultyReason(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setFaultyModal(null)}>Cancel</button>
              <button style={{ background: 'var(--danger)', color: '#fff', border: 'none',
                padding: '8px 16px', borderRadius: 6, fontWeight: 700, cursor: 'pointer',
                opacity: faultyReason.trim() ? 1 : 0.5 }}
                disabled={!faultyReason.trim() || saving}
                onClick={handleFaulty}>
                {saving ? 'Saving…' : 'Mark as Faulty'}
              </button>
            </div>
          </div>
        </div>
      )}
      {fobModal && (
        <div className="modal-overlay" onClick={() => setFobModal(null)}>
          <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Raise FOB Entry</span>
              <button className="small" onClick={() => setFobModal(null)}>✕</button>
            </div>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 8,
              padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>
              <strong style={{ color: 'var(--purple)' }}>{fobModal.batch_id}</strong>
              <span style={{ color: 'var(--text-secondary)', marginLeft: 8 }}>
                {fobModal.party} · {processCode}
              </span>
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8, color: fobType === 'rolling' ? '#7C3AED' : 'var(--accent)' }}>
              {fobType === 'rolling' ? '🟣 Rolling FOB' : '🔵 Dyeing FOB'} <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>— {fobType === 'rolling' ? 'raised at Packing' : `raised at ${procInfo.name}`}</span>
            </div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
              {([['sample', 'Sample', 'the batch waits here'], ['taka', '1 Taka FOB', 'one taka runs on to Packing']] as const).map(([k, l, d]) => (
                <button key={k} onClick={() => setFobKind(k)} style={{
                  flex: 1, padding: '8px 6px', fontSize: 13, fontWeight: fobKind === k ? 700 : 400, lineHeight: 1.25,
                  border: `1px solid ${fobKind === k ? 'var(--accent)' : 'var(--border-medium)'}`, borderRadius: 6, cursor: 'pointer',
                  background: fobKind === k ? 'var(--accent)' : 'var(--bg-primary)', color: fobKind === k ? '#fff' : 'var(--text-primary)' }}>
                  {l}<span style={{ display: 'block', fontSize: 11, fontWeight: 400, opacity: 0.85 }}>{d}</span>
                </button>
              ))}
            </div>
            {fobKind === 'taka' && (() => {
              const total = parseFloat(fobModal.kg) || 0, tk = parseFloat(takaKg) || 0
              const bad = tk <= 0 || tk >= total
              return (
                <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 12 }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <label style={{ margin: 0 }}>FOB taka kg *
                      <input type="number" min="0" step="0.01" value={takaKg} onChange={e => setTakaKg(e.target.value)} style={{ width: 100, display: 'block' }} /></label>
                    <label style={{ margin: 0 }}>Metres
                      <input type="number" min="0" step="0.1" value={takaMtr} onChange={e => setTakaMtr(e.target.value)} style={{ width: 100, display: 'block' }} /></label>
                    <span style={{ color: 'var(--text-secondary)', paddingBottom: 6 }}>batch {total} kg{fobModal.taka ? ` · ${fobModal.taka} taka` : ''}</span>
                  </div>
                  <div style={{ marginTop: 8, color: bad ? 'var(--danger)' : 'var(--text-secondary)' }}>
                    {bad ? (tk >= total && total > 0 ? 'The taka must be less than the batch — use Sample for the whole batch.' : 'Enter the kg of the FOB taka.')
                      : <>→ <b>{tk} kg</b> runs on as <b>{fobModal.batch_id}-FOB</b> up to Packing (not Dispatch) · <b>{Math.round((total - tk) * 100) / 100} kg</b> waits here on the FOB page</>}
                  </div>
                </div>
              )
            })()}
            <div className="form-group" style={{ marginBottom: 14 }}>
              <label>Reason / remark *</label>
              <textarea value={fobReason} rows={3} autoFocus
                placeholder={fobType === 'dyeing' ? 'e.g. Shade variation, Patta…' : 'e.g. Roller mark, Crease…'}
                onChange={e => setFobReason(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setFobModal(null)}>Cancel</button>
              <button className="primary" onClick={handleFob}
                disabled={!fobReason.trim() || saving || (fobKind === 'taka' && !((parseFloat(takaKg) || 0) > 0 && (parseFloat(takaKg) || 0) < (parseFloat(fobModal.kg) || 0)))}>
                {saving ? 'Saving…' : fobKind === 'taka' ? 'Raise 1 Taka FOB' : 'Add FOB Entry'}
              </button>
            </div>
          </div>
        </div>
      )}
  </>)

  // ── Phone: card layout, same rows and actions (components/MobileFmsSheet.tsx)
  if (isMobile) {
    const mq = rows.filter(r => r.cat !== 'coming' && (!q || [r.batch_id, r.sub_prod_no, r.orderNo, r.party, r.color, r.article].some(v => String(v || '').toLowerCase().includes(q))))
    return (
      <>
        <MobileFmsSheet processCode={processCode} rows={mq} allBatches={allBatches} saving={saving} now={now} delay={delayMeta}
          canEdit={canEdit} allowFaulty={procInfo.allowFaulty} allowFob={procInfo.allowFob}
          counts={{ overdue: overdueCount, dueSoon: dueSoonCount }} search={search} setSearch={setSearch}
          onDone={handleDone} onFaulty={openFaulty} onFob={openFob}
          onRollback={handleRollback} onRefresh={loadRows} fmt={(d) => fmtDateTime(d)} />
        {modals}
      </>
    )
  }

  const colW = (c: Col) => c.width
  const tableW = visible.reduce((t, c) => t + colW(c), 0)
  // one band per machine (machine steps, Running / Coming tabs)
  const blocks: { key: string; rows: any[] }[] = []
  if (machineStep && groupM) {
    for (const r of displayRows) {
      const key = r.machineName || '-'
      const last = blocks[blocks.length - 1]
      if (last && last.key === key) last.rows.push(r); else blocks.push({ key, rows: [r] })
    }
  } else blocks.push({ key: '', rows: displayRows })
  const btn: React.CSSProperties = { padding: '4px 10px', fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: 'pointer', border: '1px solid', background: 'var(--bg-primary)', whiteSpace: 'nowrap' }

  const cell = (col: Col, row: any) => {
    switch (col.id) {
      case 'created_at':    return <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{row.sentAt ? fmtDateTime(row.sentAt) : '—'}</span>
      case 'orderNo':       return <b>{row.orderNo}</b>
      case 'sub_prod_no':   return <SubProdCell value={row.sub_prod_no} />
      case 'batch_id': {
        const info = getCollabInfo(row, processCode, allBatches)
        return <>
          <b style={{ color: 'var(--accent)' }}>{row.batch_id}</b>
          {info.hasCollab && (
            <span title={`Collab with: ${info.partners.map(p => p.batchId).join(', ')}${info.allArrived ? ' — all arrived' : ' — waiting on: ' + info.partners.filter(p => !p.arrived).map(p => p.batchId).join(', ')}`}
              style={{ marginLeft: 6, fontSize: 9.5, fontWeight: 700, padding: '1px 6px', borderRadius: 8, whiteSpace: 'nowrap',
                background: info.allArrived ? '#DBEAFE' : '#FEF3C7', color: info.allArrived ? '#1E40AF' : '#92400E' }}>
              ⛓ {info.allArrived ? 'Collab · all here' : 'Collab · waiting'}
            </span>
          )}
          <div className="ord-tiny">{[row.sub_prod_no, row.party !== '-' ? row.party : ''].filter(Boolean).join(' · ')}</div>
          {row.status === 'reprocessed' && row.reprocessed_to && (
            <div className="ord-tiny" title={`This batch stopped here; its fabric continues as ${row.reprocessed_to}`}>⟳ Reprocessed → {row.reprocessed_to}</div>
          )}
        </>
      }
      case 'party':         return row.party
      case 'article':       return row.article
      case 'color':         return <b>{row.color}</b>
      case 'blend':         return row.blend || '-'
      case 'qty_kg':        return <b>{row.kg}</b>
      case 'supervisor':    return row.supervisorName
      case 'machine':       return row.machineName && row.machineName !== '-'
        ? <><b>{row.machineName}</b>{row.planNum > 0 && <span title="Machine-sheet number" style={{ marginLeft: 6, fontSize: 11, fontWeight: 800, padding: '1px 7px', borderRadius: 6, border: '1.5px solid #16A34A', color: '#166534', whiteSpace: 'nowrap' }}>#{row.planNum}</span>}</>
        : <span className="ord-nil">—</span>
      case 'sub_party':     return row.sub_party
      case 'sales_person':  return row.sales_person
      case 'width':         return row.width
      case 'gsm':           return row.gsm
      case 'lab_no':        return row.lab_no
      case 'lot_no':        return row.lot_no
      case 'challan_no':    return row.challan_no
      case 'qty_mtr':       return row.qty_mtr
      case 'no_of_taka':    return row.no_of_taka
      case 'type_of_finish':  return row.type_of_finish
      case 'type_of_packing': return row.type_of_packing
      case 'remarks':       return row.remarks
      case 'delivery_date': return row.delivery_date !== '-' ? <b style={{ color: 'var(--warning)' }}>{fmtDate(row.delivery_date)}</b> : <span className="ord-nil">—</span>
      case 'process_route': return <span style={{ color: '#2563EB', fontWeight: 600, fontSize: 12 }}>{row.routeStr}</span>
      case 'planned_date': {
        if (row.bpStatus !== 'pending')
          return row.plannedDate ? <b style={{ color: 'var(--success)' }}>{fmtDate(row.plannedDate)}</b> : <span className="ord-nil">—</span>
        const u = getUrgency(row.plannedDate)
        return <>
          {u.status === 'no_date' ? <span className="spl-stg bad" title="Generate dates in the Date Calculator">⚠ No date</span>
            : <b style={{ color: u.status === 'overdue' ? '#B91C1C' : u.status === 'due_soon' ? '#B45309' : '#047857' }}
                title={row.needsUpdate ? `Machine date is now ${ddmm(row.needsUpdate)} — press Update in the Date Calculator` : undefined}>{fmtDate(row.plannedDate)}</b>}
        </>
      }
      case 'actual_date':   return row.actualDateTime
        ? <b style={{ color: row.bpStatus === 'faulty' ? 'var(--danger)' : row.hasFob ? 'var(--purple)' : 'var(--success)' }}>{fmtDateTime(row.actualDateTime)}</b>
        : <span className="ord-nil">—</span>
      case 'time_delay': {
        if (row.cat === 'coming') return <span className="ord-nil">—</span>
        const d = delayMeta(row.plannedDate, row.actualDate, now)
        return <b style={{ color: d.late ? 'var(--danger)' : 'var(--success)' }}>{d.text}</b>
      }
      case 'actions': {
        if (row.cat === 'coming') return <span className="spl-stg run">● at {procInfo.names[canonicalCode(row.nowAt)] || row.nowAt} now</span>
        const isDone = row.bpStatus === 'done', isFaulty = row.bpStatus === 'faulty' || (row.isFaulty && row.bpStatus !== 'done'), hasFob = row.hasFob
        if (row.result) return row.result.href
          ? <a href={row.result.href} className={'spl-stg ' + row.result.cls} style={{ textDecoration: 'none', whiteSpace: 'normal' }} title="Open that page">{row.result.text} ›</a>
          : <span className={'spl-stg ' + row.result.cls} style={{ whiteSpace: 'normal' }}>{row.result.text}</span>
        if (isDone) return <span className="spl-stg ok">✓ Done</span>
        if (isFaulty) return <span className="spl-stg bad">⚠ Faulty</span>
        if (row.held) return <span className="spl-stg grey" title="Release the order on the Orders page">⏸ On hold — locked</span>
        const group = groupOf(row)
        const runningHere = sameCode(row.current_process, processCode) && row.status === 'in-process' && !row.is_faulty
        // no planned date for this step → nothing can be marked until the Date Calculator gives one
        if (row.noDate || group.some(r => r.noDate)) return (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <a href="/date-calculator" className="spl-stg bad" style={{ textDecoration: 'none', whiteSpace: 'normal' }}
              title="Done / Faulty / FOB are locked until this step has a planned date">🔒 No planned date{row.noDate ? '' : ' in the group'} — generate in Date Calculator ›</a>
            {runningHere && canEdit && <button className="edit-only" onClick={() => handleRollback(row)} disabled={saving} style={{ ...btn, color: '#475569', borderColor: '#CBD5E1' }}>↩ Send back</button>}
          </div>
        )
        return (
          <div className="edit-only" style={{ display: canEdit ? 'flex' : 'none', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
            <button onClick={() => handleDone(row)} disabled={saving} style={{ ...btn, background: '#16A34A', borderColor: '#16A34A', color: '#fff' }}
              title={group.length > 1 ? `One Done for the collab group: ${group.map(r => r.batch_id).join(', ')}` : undefined}>
              {group.length > 1 ? `✓ Done group (${group.length})` : '✓ Done'}</button>
            {procInfo.allowFaulty && <button onClick={() => openFaulty(row)} disabled={saving} style={{ ...btn, color: '#DC2626', borderColor: '#DC2626' }}>Faulty</button>}
            {procInfo.allowFob && <button onClick={() => openFob(row)} disabled={saving} style={{ ...btn, color: '#7C3AED', borderColor: '#7C3AED' }}>+ FOB</button>}
            {runningHere && <button onClick={() => handleRollback(row)} disabled={saving} style={{ ...btn, color: '#475569', borderColor: '#CBD5E1' }}
              title="Send this batch back to its previous process">↩ Send back</button>}
          </div>
        )
      }
      default: return '-'
    }
  }

  const collabKey = (r: any) => r.planNum > 0 && r.stepMachine ? `${r.stepMachine}|${r.planNum}` : ''
  const groupSize = new Map<string, number>()
  for (const r of rows) { const k = collabKey(r); if (k && r.bpStatus === 'pending') groupSize.set(k, (groupSize.get(k) || 0) + 1) }
  const activeFilters = Object.values(filters).filter(v => String(v || '').trim()).length

  return (
    <div className="content" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 42px)', padding: '12px 20px 8px', overflow: 'hidden' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 10, flexShrink: 0, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 42, height: 42, padding: '0 8px', borderRadius: 10, background: '#6D28D9', color: '#fff', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{processCode}</div>
        <div>
          <div style={{ fontSize: 19, fontWeight: 800 }}>{procInfo.name} — FMS</div>
          <div className="ord-tiny" style={{ fontSize: 12 }}>Mark each batch when it finishes here · planned date from the Date Calculator</div>
        </div>
        <div style={{ display: 'flex', marginLeft: 10 }}>
          {([['Running here', kpis.running, ''], ['Kg here', kpis.kg.toLocaleString('en-IN'), ''], ['Late', kpis.late, kpis.late ? '#B91C1C' : ''],
            ['Coming next', kpis.coming, ''], ['Done today', kpis.doneToday, '#047857']] as const).map(([l, v, c]) => (
            <div key={l} style={{ padding: '0 16px', borderLeft: '1px solid var(--border-light)' }}>
              <b style={{ fontSize: 19, display: 'block', color: c || undefined }}>{v}</b>
              <span style={{ fontSize: 10, color: 'var(--text-tertiary)', letterSpacing: '.05em', textTransform: 'uppercase' }}>{l}</span>
            </div>
          ))}
        </div>
        {dueSoonCount > 0 && <span style={{ fontSize: 11, fontWeight: 700, color: '#7C2D12', background: '#FEF3C7', padding: '2px 8px', borderRadius: 10 }}>🟡 {dueSoonCount} due soon</span>}
        <button className="ord-btn" style={{ marginLeft: 'auto' }} onClick={() => router.push('/fms')}>← All processes</button>
      </div>

      <div className="ord-top" style={{ flexShrink: 0 }}><div className="ord-tabs">
        {TABS.map(([k, l]) => (
          <button key={k} className={'ord-tab' + (tab === k ? ' cur' : '')} onClick={() => setTab(k)}><b>{count(k)}</b>{l}</button>
        ))}
      </div></div>

      {toast && (
        <div style={{ flexShrink: 0, background: 'var(--success-light)', color: 'var(--success)',
          border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px', marginBottom: 8, fontSize: 13, fontWeight: 600 }}>{toast}</div>
      )}

      <div className="ord-bar" style={{ flexShrink: 0 }}>
        <input className="ord-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search batch, sub prod no, order, party, colour…" style={{ width: 310 }} />
        {search && <button className="ord-btn" onClick={() => setSearch('')}>✕</button>}
        <button className={'ord-btn' + (filterRow ? ' on' : '')} onClick={() => setFilterRow(v => !v)}>⏷ Filter{activeFilters ? ' •' : ''}</button>
        {machineStep && <select className="ord-sel" value={machineF} onChange={e => setMachineF(e.target.value)}>
          <option value="">Machine: All</option>{machinesHere.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>}
        <button className={'ord-btn' + (wrap ? ' on' : '')} onClick={() => setPref('wrap', !wrap, setWrap)}>↵ Wrap text</button>
        {machineStep && <button className={'ord-btn' + (groupM ? ' on' : '')} onClick={() => setPref('groupM', !groupM, setGroupM)}>⚙ Group by machine</button>}
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn fms-colsbtn' + (showCols ? ' on' : '')} onClick={() => setShowCols(v => !v)}>▦ Columns ({visible.length}/{cols.length})</button>
          {showCols && <div className="ord-colsmenu" style={{ left: 0, right: 'auto', maxHeight: '60vh', overflow: 'auto' }}>
            <div className="ord-mhead">Show columns — only for you, on this sheet</div>
            {cols.map(c => (
              <label key={c.id}><input type="checkbox" checked={c.visible} onChange={() => saveCols(cols.map(x => x.id === c.id ? { ...x, visible: !x.visible } : x))} />{c.label}</label>))}
            <div className="ord-mhead" style={{ cursor: 'pointer', textTransform: 'none' }} onClick={() => { clearColPrefs(colPage); setCols(defaultCols()) }}>↺ Reset columns</div>
          </div>}
        </div>
        <span className="ord-meta"><b>{displayRows.length}</b> batch{displayRows.length === 1 ? '' : 'es'} · <b>{Math.round(displayRows.reduce((t, r) => t + (parseFloat(r.kg) || 0), 0)).toLocaleString('en-IN')}</b> kg</span>
        <span style={{ marginLeft: 'auto' }}><RefreshStamp /></span>
        <button className="ord-btn" onClick={() => loadRows()} title="Refresh">⟳</button>
      </div>

      {/* The table — the only part that scrolls */}
      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        <table className={'ord-grid mc-grid' + (wrap ? '' : ' mc-nowrap')} style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: tableW, minWidth: '100%' }}>
          <colgroup>{visible.map(c => <col key={c.id} style={{ width: colW(c) }} />)}</colgroup>
          <thead>
            <tr className="h">
              {visible.map(c => (
                <th key={c.id} className={(c.id === 'actions' ? 'stkR ' : '') + (c.id === 'qty_kg' ? 'num' : '')} title={c.label}>
                  {c.label}
                  <div className="ord-rz" onMouseDown={e => { e.preventDefault(); e.stopPropagation(); setResizing({ id: c.id, startX: e.pageX, startW: colW(c) }) }} />
                </th>
              ))}
            </tr>
            {(filterRow || activeFilters > 0) && (
              <tr className="f">
                {visible.map(c => (
                  <th key={'f-' + c.id} className={c.id === 'actions' ? 'stkR' : ''}>
                    <input value={filters[c.id] || ''} placeholder="Filter…" onChange={e => setFilters(p => ({ ...p, [c.id]: e.target.value }))} />
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {displayRows.length === 0 ? (
              <tr><td colSpan={visible.length} style={{ padding: 48, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 14 }}>
                {rows.length === 0 ? `No batches at ${procInfo.name} right now.`
                  : tab === 'running' ? `Nothing is running at ${procInfo.name} now — see Coming next.`
                  : tab === 'done' ? 'Nothing done here in the last 7 days — search to find older ones.' : 'Nothing here.'}</td></tr>
            ) : (() => {
              let i = -1
              return blocks.map(bl => (
                <React.Fragment key={'b-' + bl.key + '-' + (bl.rows[0]?.id || '')}>
                  {bl.key !== '' && <tr className="spl-grp"><td colSpan={visible.length}><b>⚙ {bl.key === '-' ? 'No machine' : bl.key}</b>
                    <span className="ord-tiny" style={{ marginLeft: 8 }}>{bl.rows.length} batch{bl.rows.length === 1 ? '' : 'es'} · {Math.round(bl.rows.reduce((t, r) => t + (parseFloat(r.kg) || 0), 0)).toLocaleString('en-IN')} kg · in machine-sheet number order</span></td></tr>}
                  {bl.rows.map(row => {
                    i++
                    const inGroup = (groupSize.get(collabKey(row)) || 0) > 1 && row.bpStatus === 'pending'
                    const cls = [row.cat === 'hold' ? 'ord-hold' : row.cat === 'done' ? 'spl-done' : '', i % 2 ? 'odd' : ''].filter(Boolean).join(' ')
                    return (
                      <tr key={row.id} className={cls}>
                        {visible.map((c, ci) => (
                          <td key={c.id} className={(c.id === 'actions' ? 'stkR ' : '') + (c.id === 'qty_kg' ? 'num' : '')}
                            style={ci === 0 && inGroup ? { boxShadow: 'inset 4px 0 0 #7C3AED' } : undefined}>
                            {cell(c, row)}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </React.Fragment>
              ))
            })()}
          </tbody>
        </table>
      </div>
      <div className="ord-legend" style={{ flexShrink: 0 }}>
        {machineStep ? 'Sorted by machine, then machine-sheet number · ⛓ purple bar = collab group, one Done for all · ' : 'Sorted by planned date · '}
        planned date from the Date Calculator (red = date passed) · Faulty / FOB buttons follow Process Master · 🔒 = no planned date, nothing can be marked · Done tab keeps 7 days, older by search · drag a column edge to resize
      </div>

      {modals}
    </div>
  )
}
