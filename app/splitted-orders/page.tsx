'use client'

// Splitted Orders — one row per batch (98% of orders are one batch), newest first.
// Tabs: All · Not started · Running · FOB / Faulty · Late · Done · Reprocessed.
// Columns in the same order as the Orders page (lib/columnOrder.ts), with the
// batch columns (Batch ID, Prod. No.) next to the order number. "Current stage"
// reads like the Split Order sheet: Not started · at Dyeing · Dyeing FOB sent ·
// Faulty · On hold · Done. ▤ Group by order puts an order's batches together.
import React, { useEffect, useState, useCallback, useMemo } from 'react'
import { machineLines } from '@/lib/machineMap'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import { isBatchFinished } from '@/lib/batchStatus'
import { todayIST, addDaysYMD } from '@/lib/istDate'
import { collabBlockMessage } from '@/lib/collab'
import { usePermission } from '@/lib/permissions'
import { SubProdEdit } from '@/components/SubProd'
import { useIsMobile } from '@/lib/useIsMobile'
import { getProcessList } from '@/lib/db'
import MobileSplittedOrders from '@/components/MobileSplittedOrders'

const STATUS_MAP: Record<string, { bg: string; color: string; label: string }> = {
  new:          { bg: 'var(--accent-light)',   color: 'var(--accent)',   label: 'New'        },
  pending:      { bg: 'var(--warning-light)',  color: 'var(--warning)',  label: 'Pending'    },
  'in-process': { bg: 'var(--accent-light)',   color: 'var(--accent)',   label: 'In Process' },
  done:         { bg: 'var(--success-light)',  color: 'var(--success)',  label: 'Done'       },
  faulty:       { bg: 'var(--danger-light)',   color: 'var(--danger)',   label: 'Faulty'     },
  hold:         { bg: 'var(--danger-light)',   color: 'var(--danger)',   label: 'On Hold'    },
  repairing:    { bg: '#FEF3C7',              color: '#D97706',          label: '🔄 Repairing'},
  'written-off':{ bg: 'var(--bg-secondary)',  color: 'var(--text-tertiary)', label: 'Written off' },
  'reprocessed':{ bg: 'var(--bg-secondary)',  color: 'var(--text-tertiary)', label: '⟳ Reprocessed' },
}

function Badge({ status }: { status: string }) {
  const b = STATUS_MAP[status] || { bg: 'var(--bg-secondary)', color: 'var(--text-tertiary)', label: status }
  return (
    <span style={{ padding: '3px 9px', borderRadius: 4, fontSize: 11,
      fontWeight: 600, background: b.bg, color: b.color, whiteSpace: 'nowrap' }}>
      {b.label}
    </span>
  )
}

const COLS_SHOWN_KEY = 'splitted.cols.v2'
const WIDTHS_KEY = 'splitted.widths.v2'
const GROUP_KEY = 'splitted.group'
const FILTER_ROW_KEY = 'splitted.filterRow'

// optional = hidden until ticked in "▦ Columns". Same order as the Orders page.
type Col = { id: string; label: string; w: number; optional?: boolean; num?: boolean; noFilter?: boolean }
const COLS: Col[] = [
  { id: 'order_number',    label: 'ORDER #',         w: 105 },
  { id: 'created_at',      label: 'TIMESTAMP',       w: 140, optional: true },
  { id: 'batch_id',        label: 'BATCH ID',        w: 138 },
  { id: 'sub_prod_no',     label: 'PROD. NO.',       w: 88 },
  { id: 'party',           label: 'PARTY',           w: 58 },
  { id: 'sub_party',       label: 'SUB PARTY',       w: 132 },
  { id: 'sales_person',    label: 'SALES PERSON',    w: 120, optional: true },
  { id: 'article',         label: 'ARTICLE',         w: 100 },
  { id: 'blend',           label: 'BLEND',           w: 80,  optional: true },
  { id: 'width',           label: 'WIDTH',           w: 70,  optional: true },
  { id: 'gsm',             label: 'GSM',             w: 70,  optional: true },
  { id: 'color',           label: 'COLOR',           w: 90 },
  { id: 'lab_no',          label: 'LAB NO.',         w: 85 },
  { id: 'lot_no',          label: 'LOT NO.',         w: 100 },
  { id: 'challan_no',      label: 'CHALLAN NO.',     w: 110, optional: true },
  { id: 'kg',              label: 'KG',              w: 64,  num: true },
  { id: 'mtr',             label: 'MTR',             w: 80,  num: true, optional: true },
  { id: 'taka',            label: 'TAKA',            w: 52,  num: true },
  { id: 'type_of_finish',  label: 'FINISH',          w: 110, optional: true },
  { id: 'type_of_packing', label: 'PACKING',         w: 90,  optional: true },
  { id: 'remarks',         label: 'REMARKS',         w: 116 },
  { id: 'order_qty_kg',    label: 'ORDER QTY (KG)',  w: 110, num: true, optional: true },
  { id: 'supervisor',      label: 'SUPERVISOR',      w: 92 },
  { id: 'process_route',   label: 'PROCESS ROUTE',   w: 145, noFilter: true },
  { id: 'stage',           label: 'CURRENT STAGE',   w: 125 },
  { id: 'machine',         label: 'MACHINE · PLAN',  w: 140 },
  { id: 'delivery',        label: 'DELIVERY',        w: 90 },
  { id: 'batch_status',    label: 'BATCH STATUS',    w: 110, optional: true },
  { id: 'actions',         label: 'ACTIONS',         w: 160, noFilter: true },
]

const TABS: { key: string; label: string; dot?: boolean }[] = [
  { key: 'all',      label: 'All' },
  { key: 'waiting',  label: 'Not started' },
  { key: 'running',  label: 'Running' },
  { key: 'fob',      label: 'FOB / Faulty' },
  { key: 'late',     label: 'Late', dot: true },
  { key: 'done',     label: 'Done' },
  { key: 'reproc',   label: 'Reprocessed' },
]

const ddmm = (iso: any) => {
  if (!iso) return ''
  const d = new Date(String(iso).length === 10 ? String(iso) + 'T00:00:00' : iso)
  return isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })
}
const daysSince = (iso: any) => {
  if (!iso) return null
  const d = new Date(String(iso).length === 10 ? String(iso) + 'T00:00:00' : iso); if (isNaN(d.getTime())) return null
  const a = new Date(); a.setHours(0, 0, 0, 0); d.setHours(0, 0, 0, 0)
  return Math.round((a.getTime() - d.getTime()) / 86400000)
}
const notStarted = (b: any) => b.status === 'pending' && !b.current_process && !b.is_done && !b.sent_at

export default function SplittedOrdersPage() {
  const [rows,       setRows]       = useState<any[]>([])
  const [allBatches, setAllBatches] = useState<any[]>([])   // every batch — for the collab check
  const [orderInfo,  setOrderInfo]  = useState<Record<string, { qty: number; split: number; n: number }>>({})
  const [loading,    setLoading]    = useState(true)
  const [toast,      setToast]      = useState<{msg:string;err?:boolean}|null>(null)
  const [tab,        setTab]        = useState('all')
  const [search,     setSearch]     = useState('')
  const [supFilter,  setSupFilter]  = useState('all')
  const [machFilter, setMachFilter] = useState('all')
  // Dispatch (open batches only): overdue · due in 7 days · no date — the order's Final Dispatch (DELIVERY column); ?dispatch=overdue opens it set
  const [dispFilter, setDispFilter] = useState('all')
  useEffect(() => { try { const d = new URLSearchParams(window.location.search).get('dispatch'); if (d && ['overdue', 'week', 'nodate'].includes(d)) setDispFilter(d) } catch {} }, [])
  const [colFilters, setColFilters] = useState<Record<string,string>>({})
  const [colsMenu,   setColsMenu]   = useState(false)
  const [resizing,   setResizing]   = useState<{id:string;startX:number;startW:number}|null>(null)
  const [shown, setShown] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(COLS_SHOWN_KEY) || '[]')) } catch { return new Set() }
  })
  const [widths, setWidths] = useState<Record<string, number>>(() => {
    const w = Object.fromEntries(COLS.map(c => [c.id, c.w]))
    try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(WIDTHS_KEY) || '{}'))) if (k in w && typeof v === 'number' && v >= 50) w[k] = v } catch {}
    return w
  })
  const [group, setGroup] = useState<boolean>(() => { try { return localStorage.getItem(GROUP_KEY) === '1' } catch { return false } })
  const [filterRow, setFilterRow] = useState<boolean>(() => { try { return localStorage.getItem(FILTER_ROW_KEY) === '1' } catch { return false } })
  // Sub Prod No. can be changed by whoever may split (lib/access.ts set_sub_prod)
  const spPerm = usePermission(['/orders', '/supervisor', '/split-order', '/splitted-orders'])
  const isMobile = useIsMobile()

  const showToast = (msg: string, err = false) => {
    setToast({msg, err})
    setTimeout(() => setToast(null), 3500)
  }

  // ── Load ──────────────────────────────────────────────────────────────────
  // silent = auto-refresh: no spinner, the table just updates in place
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [batchRes, orderRes, repairRes, machRes, fobRes, faultyRes, procRes] = await Promise.all([
        fetch('/api/batches', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/orders',  { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/repairing-orders',   { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/machines', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/fob', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        fetch('/api/faulty', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
        getProcessList().catch(() => ({ data: [] as any[] })),
      ])
      const machName: Record<string, string> = {}
      for (const m of (machRes.data || []) as any[]) machName[m.id] = m.name
      const procName: Record<string, string> = {}
      for (const p of ((procRes as any).data || []) as any[]) procName[p.code] = p.name
      const batches: any[] = batchRes.data || []
      setAllBatches(batches)
      const orders:  any[] = orderRes.data || []
      const repairs: any[] = repairRes.data || []
      const oMap: Record<string, any> = {}
      for (const o of orders) oMap[o.id] = o

      // open FOB / faulty per batch (what "Current stage" says while it waits on them)
      const fobOf: Record<string, any> = {}
      for (const f of (fobRes.data || []) as any[]) if (f.batch_id && ['open', 'sent', 'repairing'].includes(f.status) && !fobOf[f.batch_id]) fobOf[f.batch_id] = f
      const faultyOf: Record<string, any> = {}
      for (const f of (faultyRes.data || []) as any[]) if (f.batch_id && ['open', 'repairing'].includes(f.status) && !faultyOf[f.batch_id]) faultyOf[f.batch_id] = f

      // Build set of batch UUIDs where repairing_order.status = 'pending'
      // These have NOT been split yet → exclude from Splitted Orders
      // Only after Full Split / Split → ro.status = 'In Repair' → batch shows
      const repairPendingUUIDs = new Set(
        repairs
          .filter((r: any) => r.status === 'pending')
          .map((r: any) => r.batch_id)
          .filter(Boolean)
      )

      // Also exclude batches with status='repairing' (safety net)
      const splitBatches = batches.filter((b: any) =>
        b.status !== 'repairing' && !repairPendingUUIDs.has(b.id)
      )

      // A repair batch is a NEW batch on this sheet: its timestamp is when it came
      // out of Repairing (Split / Full Split = the repair order was completed),
      // and it is sorted by that, newest first — not tucked under its original.
      const splitAt: Record<string, string> = {}      // batch uuid → time its repair was split
      for (const r of repairs) {
        if (r.status !== 'completed' || !r.batch_id || !r.updated_at) continue
        if (!splitAt[r.batch_id] || r.updated_at > splitAt[r.batch_id]) splitAt[r.batch_id] = r.updated_at
      }
      const byName: Record<string, any> = {}
      for (const b of batches) byName[b.batch_id] = b
      const originalOf: Record<string, string> = {}   // B2-R → B2 (new-style full reprocess)
      for (const b of batches) if (b.status === 'reprocessed' && b.reprocessed_to) originalOf[b.reprocessed_to] = b.batch_id
      // "Repair of B2" — the batch this repair fabric came from
      const repairOf = (b: any): string | null => {
        const name = String(b.batch_id || '')
        const parent = byName[name.replace(/-S\d+$/, '')] || b       // split parts (B2-R-S1) belong to B2-R
        if (originalOf[parent.batch_id]) return originalOf[parent.batch_id]
        if (splitAt[parent.id]) {                                     // older -R batches: name without -R
          const base = String(parent.batch_id).replace(/-R\d*$/, '').replace(/-R+$/, '')
          return base !== parent.batch_id ? base : null
        }
        return null
      }
      const tsOf = (b: any) => splitAt[b.id] || b.created_at || ''
      const nat = (x: any, y: any) => String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true })
      splitBatches.sort((a: any, b: any) => nat(tsOf(b), tsOf(a)) || nat(a.batch_id, b.batch_id))

      // per order: qty, kg split (reprocessed originals not counted), number of batches
      const oi: Record<string, { qty: number; split: number; n: number }> = {}
      for (const b of batches) {
        const o = oMap[b.order_id]; if (!o) continue
        const x = (oi[b.order_id] = oi[b.order_id] || { qty: parseFloat(o.qty_kg) || 0, split: 0, n: 0 })
        if (b.status !== 'reprocessed') { x.split += parseFloat(b.kg) || 0; x.n++ }
      }
      setOrderInfo(oi)

      setRows(splitBatches.map(b => {
        const o = oMap[b.order_id] || {}
        const pd = o.planned_dates || {}
        const cur = b.current_process ? (b.batch_processes || []).find((p: any) => p.process_code === b.current_process) : null
        const plan = b.date_calc_plan || {}
        return {
          ...b,
          batch_created_at: b.created_at,
          created_at:      tsOf(b),            // TIMESTAMP column: repair batches = when split out of Repairing
          repair_of:       repairOf(b),
          order_number:    o.order_number     || '-',
          order_created:   o.created_at       || null,
          order_status:    o.status           || '',
          hold_reason:     o.hold_reason      || '',
          party:           o.party            || '-',
          sub_party:       o.sub_party        || '-',
          sales_person:    o.sales_person     || '-',
          article:         o.article          || '-',
          color:           o.color            || '-',
          blend:           o.blend            || '-',
          width:           o.width            || '-',
          gsm:             o.gsm              || '-',
          lab_no:          o.lab_no           || '-',
          lot_no:          o.lot_no           || '-',
          challan_no:      o.challan_no       || '-',
          type_of_finish:  o.type_of_finish   || '-',
          type_of_packing: o.type_of_packing  || '-',
          remarks:         o.remarks          || '',
          order_qty_kg:    o.qty_kg           || '-',
          supervisor:      o.supervisors?.name || b.supervisors?.name || '-',
          process_route:   (b.process_route?.length ? b.process_route : o.process_route) || [],
          delivery:        pd.FinalDispatch || o.delivery_date || pd.Dispatch || null,
          // Machine: prefer batch machine (set by supervisor for repair) over order machine
          machine_name:    b.machines?.name || o.machines?.name || '-',
          // every machine of this batch per process: the batch's own map (one machine
          // per process, set at split), else the order's picks, else the single machine
          machine_lines:   machineLines(b, o, machName),
          plan_no:         plan.planNumber ?? null,
          plan_date:       plan.plannedDate || null,
          at_since:        cur ? (cur.received_at || cur.sent_at || null) : null,
          cur_name:        b.current_process ? (procName[b.current_process] || b.current_process) : '',
          fob:             fobOf[b.id] || null,
          faulty:          faultyOf[b.id] || null,
        }
      }))
    } catch (e: any) {
      showToast('Failed to load: ' + e.message, true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load(true))

  // ── Column resize ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => {
      const w = Math.max(50, resizing.startW + e.clientX - resizing.startX)
      setWidths(p => ({ ...p, [resizing.id]: w }))
    }
    const onUp = () => {
      setResizing(null)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setWidths(p => { try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(p)) } catch {} return p })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [resizing])

  // close the Columns menu on outside click / Esc
  useEffect(() => {
    if (!colsMenu) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'mousedown' && (e.target as HTMLElement | null)?.closest?.('.ord-colsmenu, .spl-colsbtn')) return
      setColsMenu(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [colsMenu])

  // ── Current stage (like the Split Order sheet) ─────────────────────────────
  type Stage = { kind: 'wait' | 'run' | 'fob' | 'bad' | 'ok' | 'grey'; text: string; sub?: string }
  const stageOf = useCallback((r: any): Stage => {
    if (r.status === 'reprocessed') return { kind: 'grey', text: '⟳ Reprocessed', sub: r.reprocessed_to ? `→ ${r.reprocessed_to}` : undefined }
    if (r.order_status === 'cancelled' && notStarted(r)) return { kind: 'grey', text: '✕ Order cancelled' }
    if (isBatchFinished(r)) return { kind: 'ok', text: r.status === 'written-off' ? 'Written off' : '✓ Done' }
    if (r.order_status === 'hold') return { kind: 'bad', text: '⏸ On hold', sub: r.hold_reason ? `order: ${r.hold_reason}` : undefined }
    if (r.faulty) return { kind: 'bad', text: r.faulty.status === 'repairing' ? 'Faulty · in repair' : 'Faulty', sub: r.faulty.faulty_type || undefined }
    if (r.fob) {
      const t = r.fob.fob_type ? `${String(r.fob.fob_type).replace(/^\w/, (c: string) => c.toUpperCase())} FOB` : 'FOB'
      if (r.fob.status === 'sent') return { kind: 'fob', text: `${t} sent` }
      if (r.fob.status === 'repairing') return { kind: 'bad', text: `${t} rejected / Reprocess` }
      return { kind: 'fob', text: t }
    }
    if (r.status === 'faulty') return { kind: 'bad', text: 'Faulty' }
    if (r.current_process) {
      const d = daysSince(r.at_since)
      return { kind: 'run', text: `at ${r.cur_name || r.current_process}`, sub: r.at_since ? `since ${ddmm(r.at_since)}${d !== null ? ` · ${d} d` : ''}` : undefined }
    }
    if (notStarted(r)) return { kind: 'wait', text: '⏳ Not started' }
    return { kind: 'run', text: STATUS_MAP[r.status]?.label || r.status || '—' }
  }, [])

  const isLate = (r: any) => !!r.delivery && !isBatchFinished(r) && r.order_status !== 'cancelled' && (daysSince(r.delivery) || 0) > 0
  const inTab = useCallback((r: any, t: string) => {
    if (t === 'reproc') return r.status === 'reprocessed'
    if (r.status === 'reprocessed') return false
    switch (t) {
      case 'waiting': return notStarted(r) && r.order_status !== 'cancelled'
      case 'running': return !notStarted(r) && !isBatchFinished(r)
      case 'fob':     return !!r.fob || !!r.faulty || r.status === 'faulty'
      case 'late':    return isLate(r)
      case 'done':    return isBatchFinished(r)
    }
    return true
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  // text of a column (filters, search, Excel)
  const textOf = useCallback((r: any, id: string): string => {
    switch (id) {
      case 'order_number': return `${r.order_number} ${ddmm(r.order_created)}`
      case 'created_at': return r.created_at ? new Date(r.created_at).toLocaleString('en-GB') : ''
      case 'machine': return (r.machine_lines || []).map((l: any) => `${l.code} ${l.names.join(' ')}`).join(' ') + (r.plan_no ? ` #${r.plan_no}` : '')
      case 'stage': { const s = stageOf(r); return [s.text, s.sub].filter(Boolean).join(' ') }
      case 'delivery': return ddmm(r.delivery)
      case 'process_route': return (r.process_route || []).join(' ')
      case 'batch_status': return STATUS_MAP[r.status]?.label || r.status || ''
    }
    return String(r[id] ?? '')
  }, [stageOf])

  const supervisorsList = useMemo(() => [...new Set(rows.map(r => r.supervisor).filter((x: string) => x && x !== '-'))].sort(), [rows])
  const machinesList = useMemo(() => [...new Set(rows.flatMap(r => (r.machine_lines || []).flatMap((l: any) => l.names)))].sort() as string[], [rows])

  const base = useMemo(() => {
    let list = rows
    if (search.trim()) {
      const q = search.toLowerCase()
      list = list.filter(r => ['order_number', 'batch_id', 'sub_prod_no', 'party', 'sub_party', 'article', 'color', 'lab_no', 'lot_no', 'challan_no', 'remarks', 'supervisor']
        .some(k => String(r[k] ?? '').toLowerCase().includes(q)) || textOf(r, 'machine').toLowerCase().includes(q))
    }
    if (supFilter !== 'all') list = list.filter(r => r.supervisor === supFilter)
    if (machFilter !== 'all') list = list.filter(r => (r.machine_lines || []).some((l: any) => l.names.includes(machFilter)))
    if (dispFilter !== 'all') {
      const today = todayIST(), week = addDaysYMD(today, 7)
      list = list.filter(r => {
        if (isBatchFinished(r) || r.order_status === 'cancelled') return false
        const d = r.delivery ? String(r.delivery).slice(0, 10) : ''
        return dispFilter === 'nodate' ? !d : dispFilter === 'overdue' ? !!d && d < today : !!d && d >= today && d <= week
      })
    }
    Object.entries(colFilters).forEach(([id, val]) => {
      if (!val.trim()) return
      const q = val.toLowerCase()
      list = list.filter(r => textOf(r, id).toLowerCase().includes(q))
    })
    return list
  }, [rows, search, supFilter, machFilter, dispFilter, colFilters, textOf])
  const tabCounts = useMemo(() => Object.fromEntries(TABS.map(t => [t.key, base.filter(r => inTab(r, t.key)).length])), [base, inTab])
  const filtered = useMemo(() => {
    const list = base.filter(r => inTab(r, tab))
    if (!group) return list
    // batches of one order together; orders in the order of their newest batch
    const first: Record<string, number> = {}
    list.forEach((r, i) => { if (!(r.order_id in first)) first[r.order_id] = i })
    return [...list].sort((a, b) => (first[a.order_id] - first[b.order_id]) || String(a.batch_id).localeCompare(String(b.batch_id), undefined, { numeric: true }))
  }, [base, inTab, tab, group])
  const filteredKg = useMemo(() => filtered.reduce((t, r) => t + (parseFloat(r.kg) || 0), 0), [filtered])

  // ── Delete batch ───────────────────────────────────────────────────────────
  const handleDelete = async (row: any) => {
    if (row.is_done || row.status === 'done' || row.status === 'in-process') {
      alert('Cannot delete — this batch is already in process or completed.')
      return
    }
    if (!confirm(`Delete batch ${row.batch_id} (${row.kg} Kg)?\nThis qty will be available for re-splitting on order ${row.order_number}.`)) return
    try {
      const res  = await fetch('/api/batches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_batch', id: row.id, order_id: row.order_id }),
      })
      const data = await res.json()
      if (!data.ok) { alert('Error: ' + (data.error || 'Unknown')); return }
      showToast(`✓ Batch ${row.batch_id} deleted — ${row.kg} Kg available for re-splitting`)
      load()
    } catch (err: any) { alert('Network error: ' + err.message) }
  }

  // ── Mark done ──────────────────────────────────────────────────────────────
  const handleDone = async (row: any) => {
    // same rule as the FMS page: a collab batch moves on only when its
    // partners have arrived at this process too
    const block = collabBlockMessage(row, row.current_process, allBatches)
    if (block) { alert(block); return }
    if (!confirm(`Mark ${row.batch_id} done in ${row.current_process}?`)) return
    try {
      const res  = await fetch('/api/batches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'process_done', batch_id: row.id, process_code: row.current_process }),
      })
      const data = await res.json()
      if (!data.ok) { alert('Error: ' + data.error); if (data.stale) load(); return }
      showToast(`✓ ${row.batch_id} ${data.next_process ? '→ ' + data.next_process : 'completed!'}`)
      load()
    } catch (err: any) { alert('Network error: ' + err.message) }
  }

  // ⬇ Excel: the batches on screen, every column
  const exportExcel = async () => {
    const XLSX = await import('xlsx')
    const data = filtered.map(r => Object.fromEntries(COLS.filter(c => c.id !== 'actions').map(c => {
      const label = c.label.charAt(0) + c.label.slice(1).toLowerCase()
      if (c.num) return [label, parseFloat(r[c.id === 'kg' ? 'kg' : c.id]) || 0]
      if (c.id === 'sub_prod_no') return [label, r.sub_prod_no || '']
      return [label, textOf(r, c.id).trim()]
    })))
    const ws = XLSX.utils.json_to_sheet(data)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Splitted Orders')
    XLSX.writeFile(wb, `Splitted-Orders-${TABS.find(t => t.key === tab)?.label.replace(/[^A-Za-z0-9]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  const visible = COLS.filter(c => !c.optional || shown.has(c.id))
  const toggleCol = (id: string) => setShown(prev => {
    const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id)
    try { localStorage.setItem(COLS_SHOWN_KEY, JSON.stringify([...n])) } catch {}
    return n
  })
  const activeColFilters = Object.values(colFilters).filter(v => v.trim()).length

  const renderCell = (col: Col, row: any) => {
    switch (col.id) {
      case 'order_number':
        return <>
          <strong style={{ color: 'var(--accent)' }}>{row.order_number}</strong>
          {row.order_created && <div className="ord-tiny">{ddmm(row.order_created)}</div>}
        </>
      case 'created_at':
        return <span className="ord-tiny">
          {row.created_at ? new Date(row.created_at).toLocaleString('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '-'}
        </span>
      case 'party':           return row.party
      case 'sub_party':       return <span style={{ color: 'var(--text-secondary)' }}>{row.sub_party}</span>
      case 'article':         return <span style={{ fontWeight: 500 }}>{row.article}</span>
      case 'blend':           return <span style={{ color: 'var(--text-secondary)' }}>{row.blend}</span>
      case 'remarks':         return row.remarks ? <span style={{ fontSize: 11.5 }}>{row.remarks}</span> : <span className="ord-nil">—</span>
      case 'order_qty_kg':    return <strong>{row.order_qty_kg}</strong>
      case 'process_route': {
        const route: string[] = row.process_route || []
        const ci = route.indexOf(row.current_process)
        const done = isBatchFinished(row)
        return (
          <span className="ord-route">
            {route.map((c: string, i: number) => (
              <span key={i} className={done || (ci >= 0 && i < ci) ? 'done' : c === row.current_process ? 'now' : ''}>{c}</span>
            ))}
          </span>
        )
      }
      case 'stage': {
        const s = stageOf(row)
        return <>
          <span className={`spl-stg ${s.kind}`}>{s.text}</span>
          {s.sub && <div className="ord-tiny" style={{ whiteSpace: 'normal', color: s.kind === 'bad' ? '#B91C1C' : undefined }}>{s.sub}</div>}
        </>
      }
      case 'machine':
        return <>
          {row.machine_lines?.length ? row.machine_lines.map((l: any) => (
            <div key={l.code} style={{ display: 'flex', gap: 4, alignItems: 'flex-start', flexWrap: 'wrap', marginBottom: 1 }}>
              {l.code && row.machine_lines.length > 1 && <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', minWidth: 14 }}>{l.code}</span>}
              <span>{l.names.join(', ')}</span>
            </div>
          )) : <span className="ord-nil">—</span>}
          <div className="ord-tiny">{row.plan_no ? `plan #${row.plan_no}${row.plan_date ? ` · ${ddmm(row.plan_date)}` : ''}` : 'not planned'}</div>
        </>
      case 'delivery': {
        if (!row.delivery) return <span className="ord-nil">—</span>
        const late = isLate(row) ? daysSince(row.delivery) : 0
        return <>{ddmm(row.delivery)}{late ? <> <span className="ord-chip bad">{late} d late</span></> : null}</>
      }
      case 'batch_id':
        return <>
          <strong>{row.batch_id}</strong>
          {(row.repair_of || /-R(\d*)?(-S\d+)?$/.test(String(row.batch_id))) && (
            <span title={row.repair_of ? `Repair batch — the fabric of ${row.repair_of}, reprocessed` : 'Repair batch'}
              style={{ display: 'block', fontSize: 10.5, fontWeight: 600, marginTop: 1, color: '#B45309' }}>🔁 repair batch{row.repair_of ? ` of ${row.repair_of}` : ''}</span>
          )}
        </>
      case 'sub_prod_no':
        return <SubProdEdit batchId={row.id} value={row.sub_prod_no} canEdit={spPerm.canEdit}
          onSaved={v => { setRows(p => p.map(r => r.id === row.id ? { ...r, sub_prod_no: v } : r)); showToast(`✓ ${row.batch_id}: Sub Prod No. ${v || 'cleared'}`) }} />
      case 'kg':
        return <strong>{parseFloat(row.kg) || 0}</strong>
      case 'mtr':
        return row.mtr != null ? <span>{Number(row.mtr).toLocaleString()}</span> : <span className="ord-nil">-</span>
      case 'taka':
        return row.taka != null ? <span>{row.taka}</span> : <span className="ord-nil">-</span>
      case 'batch_status':
        return <>
          <Badge status={row.status || 'pending'} />
          {row.status === 'reprocessed' && row.reprocessed_to && (
            <a href={`/batches/${encodeURIComponent(row.reprocessed_to)}`} style={{ display: 'block', fontSize: 10, fontWeight: 600, marginTop: 2, color: 'var(--text-tertiary)' }}>→ {row.reprocessed_to}</a>
          )}
        </>
      case 'actions': {
        const held = row.order_status === 'hold'
        const canDone = !!row.current_process && !isBatchFinished(row) && !held && !row.fob && !row.faulty && row.status !== 'faulty'
        return (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            {canDone && spPerm.canEdit && (
              <button className="xs success" style={{ fontWeight: 700 }} onClick={() => handleDone(row)}>✓ Done at {row.current_process}</button>
            )}
            {!isBatchFinished(row) && row.status !== 'in-process' && !held && notStarted(row) && (
              <button className="xs"
                style={{ background: 'var(--danger-light)', color: 'var(--danger)', border: '1px solid var(--danger)', cursor: 'pointer' }}
                onClick={() => handleDelete(row)}>
                🗑 Delete
              </button>
            )}
            <a className="xs spl-open" href={`/batches/${encodeURIComponent(row.batch_id)}`}>Open ▸</a>
          </div>
        )
      }
      default: return row[col.id] ?? '-'
    }
  }

  // Only blank the page on the true first load; handleDelete/handleDone
  // both call load() again afterward.
  if (loading && rows.length === 0) return (
    <div style={{display:'flex',alignItems:'center',justifyContent:'center',height:'60vh',color:'var(--text-tertiary)',fontSize:14}}>
      Loading batches…
    </div>
  )

  if (rows.length === 0) return (
    <div className="content" style={{padding:20}}>
      <div style={{textAlign:'center',padding:60}}>
        <div style={{fontSize:36,marginBottom:10}}>✂</div>
        <div style={{fontSize:15,fontWeight:600,marginBottom:6}}>No Split Batches Yet</div>
        <div style={{fontSize:12,color:'var(--text-tertiary)',marginBottom:20}}>Split orders from the Orders page.</div>
        <button className="primary" onClick={() => window.location.href='/orders'}>Go to Orders →</button>
      </div>
    </div>
  )

  // ── Phone: card layout (components/MobileSplittedOrders.tsx)
  if (isMobile) {
    return <MobileSplittedOrders rows={filtered} total={base.filter(r => r.status !== 'reprocessed').length} canEdit={spPerm.canEdit} toast={toast}
      onSubProd={(row, v) => { setRows(p => p.map(r => r.id === row.id ? { ...r, sub_prod_no: v } : r)); showToast(`✓ ${row.batch_id}: Sub Prod No. ${v || 'cleared'}`) }}
      onDone={handleDone} onDelete={handleDelete} onRefresh={load} />
  }

  return (
    <div className="content" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 42px)', padding: '12px 20px 0' }}>

      {/* Title + tabs */}
      <div className="ord-top">
        <div style={{ fontSize: 15, fontWeight: 700, marginRight: 6 }}>✂ Splitted Orders</div>
        <div className="ord-tabs">
          {TABS.map(t => (
            <button key={t.key} className={'ord-tab' + (tab === t.key ? ' cur' : '')} onClick={() => setTab(t.key)}>
              <b>{tabCounts[t.key] ?? 0}</b>{t.label}
              {t.dot && (tabCounts[t.key] ?? 0) > 0 && <span className="ord-dot" />}
            </button>
          ))}
        </div>
      </div>

      {/* Toolbar */}
      <div className="ord-bar">
        <input value={search} onChange={e => setSearch(e.target.value)} className="ord-search"
          placeholder="Search batch, production no, order, party, sub party, article, colour, lot…" />
        <button className={'ord-btn' + (filterRow || activeColFilters ? ' on' : '')}
          onClick={() => setFilterRow(v => { try { localStorage.setItem(FILTER_ROW_KEY, v ? '0' : '1') } catch {} return !v })}>
          ⏷ Filter{activeColFilters ? ` (${activeColFilters})` : ''}
        </button>
        {activeColFilters > 0 && <button className="ord-btn" onClick={() => setColFilters({})} title="Clear column filters">✕</button>}
        <select value={supFilter} onChange={e => setSupFilter(e.target.value)} className="ord-sel">
          <option value="all">Supervisor: All</option>
          {supervisorsList.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={machFilter} onChange={e => setMachFilter(e.target.value)} className="ord-sel">
          <option value="all">Machine: All</option>
          {machinesList.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <select value={dispFilter} onChange={e => setDispFilter(e.target.value)} className="ord-sel" title="By the order's dispatch date (DELIVERY column) — batches not finished yet"
          style={dispFilter !== 'all' ? { borderColor: 'var(--accent)', background: 'var(--accent-light)' } : undefined}>
          <option value="all">Dispatch: All</option>
          <option value="overdue">Dispatch: Overdue</option>
          <option value="week">Dispatch: Due in 7 days</option>
          <option value="nodate">Dispatch: No date</option>
        </select>
        <button className={'ord-btn' + (group ? ' on' : '')} title="Put the batches of one order together"
          onClick={() => setGroup(v => { try { localStorage.setItem(GROUP_KEY, v ? '0' : '1') } catch {} return !v })}>▤ Group by order</button>
        <span className="ord-meta"><b>{filtered.length}</b> batch{filtered.length === 1 ? '' : 'es'} · <b>{Math.round(filteredKg).toLocaleString('en-IN')}</b> kg</span>
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn spl-colsbtn' + (colsMenu ? ' on' : '')} onClick={() => setColsMenu(v => !v)}>▦ Columns</button>
          {colsMenu && (
            <div className="ord-colsmenu">
              <div className="ord-mhead">Extra columns</div>
              {COLS.filter(c => c.optional).map(c => (
                <label key={c.id}>
                  <input type="checkbox" checked={shown.has(c.id)} onChange={() => toggleCol(c.id)} />
                  {c.label.charAt(0) + c.label.slice(1).toLowerCase()}
                </label>
              ))}
            </div>
          )}
        </div>
        <button className="ord-btn" onClick={exportExcel} title="Download the batches on screen as an Excel file">⬇ Excel</button>
        <RefreshStamp />
        <button className="ord-btn" onClick={() => load()} title="Refresh">⟳</button>
      </div>

      {/* Toast */}
      {toast && (
        <div style={{flexShrink:0,borderRadius:8,padding:'8px 14px',marginBottom:8,fontSize:13,fontWeight:600,
          background: toast.err ? 'var(--danger-light)' : 'var(--success-light)',
          color:      toast.err ? 'var(--danger)'       : 'var(--success)',
          border: `1px solid ${toast.err ? 'var(--danger)' : 'var(--success)'}`}}>
          {toast.msg}
        </div>
      )}

      {/* Table */}
      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        <table className="ord-grid" style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed',
          width: visible.reduce((s, c) => s + widths[c.id], 0) + 'px', minWidth: '100%' }}>
          <colgroup>{visible.map(c => <col key={c.id} style={{ width: widths[c.id] }} />)}</colgroup>
          <thead>
            <tr className="h">
              {visible.map(col => (
                <th key={col.id} className={(col.id === 'actions' ? 'stkR ' : '') + (col.num ? 'num' : '')}>
                  {col.label}
                  <div className="ord-rz" onMouseDown={e => { e.preventDefault(); setResizing({ id: col.id, startX: e.clientX, startW: widths[col.id] }) }} />
                </th>
              ))}
            </tr>
            {(filterRow || activeColFilters > 0) && (
              <tr className="f">
                {visible.map(col => (
                  <th key={`f-${col.id}`} className={col.id === 'actions' ? 'stkR' : ''}>
                    {!col.noFilter && (
                      <input value={colFilters[col.id] || ''} placeholder="Filter…"
                        onChange={e => setColFilters(p => ({ ...p, [col.id]: e.target.value }))} />
                    )}
                  </th>
                ))}
              </tr>
            )}
          </thead>

          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={visible.length} style={{ padding: 40, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 13 }}>
                  No batches in “{TABS.find(t => t.key === tab)?.label}” with these filters.
                </td>
              </tr>
            ) : filtered.map((row, i) => {
              const head = group && (i === 0 || filtered[i - 1].order_id !== row.order_id)
              const oi = orderInfo[row.order_id]
              const cls = [row.order_status === 'hold' && !isBatchFinished(row) ? 'ord-hold' : '', row.order_status === 'cancelled' || row.status === 'reprocessed' ? 'ord-cancel' : '',
                isBatchFinished(row) && row.status !== 'reprocessed' ? 'spl-done' : '', i % 2 ? 'odd' : ''].filter(Boolean).join(' ')
              return (
                <React.Fragment key={row.id || i}>
                  {head && (
                    <tr className="spl-grp">
                      <td colSpan={visible.length}>
                        <b style={{ color: 'var(--accent)' }}>{row.order_number}</b>{' '}
                        <span className="ord-tiny">
                          · {[row.sub_party !== '-' ? row.sub_party : row.party, row.article, row.color].join(' · ')}
                          {oi ? ` · order ${Math.round(oi.qty * 100) / 100} kg · ${oi.n} batch${oi.n === 1 ? '' : 'es'} · ${Math.round(oi.split * 100) / 100} / ${Math.round(oi.qty * 100) / 100} kg split` : ''}
                        </span>
                        {row.order_status === 'hold' && <span className="ord-chip bad" style={{ marginLeft: 8 }}>⏸ order on hold{row.hold_reason ? ` — ${row.hold_reason}` : ''}</span>}
                        {row.order_status === 'cancelled' && <span className="ord-chip" style={{ marginLeft: 8, background: '#F3F4F6', color: '#4B5563' }}>✕ order cancelled</span>}
                      </td>
                    </tr>
                  )}
                  <tr className={cls}>
                    {visible.map(col => (
                      <td key={col.id} className={(col.id === 'actions' ? 'stkR ' : '') + (col.num ? 'num' : '')}>
                        {renderCell(col, row)}
                      </td>
                    ))}
                  </tr>
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="ord-legend">
        One row per batch, newest first · ▤ Group by order puts an order’s batches together · red row = order on hold · grey = reprocessed / order cancelled ·
        Route: <span className="ord-route"><span className="done">D</span><span className="now">F</span><span>Qa</span></span> done / now / still to come · Late = delivery date passed and not done
      </div>
    </div>
  )
}
