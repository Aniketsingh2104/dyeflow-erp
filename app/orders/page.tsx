'use client'

import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import { useRouter } from 'next/navigation'
import {
  getOrders, createOrder, updateOrder, deleteOrder,
  assignSupervisor as apiAssignSupervisor,
  updateOrderStatus, bulkUpdateOrders,
  getSupervisors, getCustomers, getMachines,
  createSplitsAsking, getCurrentUser,
} from '@/lib/db'
import { cleanSubProd, subProdFromRemarks } from '@/lib/subProd'
import AutoSplitModal from '@/components/AutoSplitModal'
import OrderChangesBox from '@/components/OrderChangesBox'
import LabRecipeBox from '@/components/LabRecipeBox'
import LabNoCell from '@/components/LabNoCell'
import { getProcessList } from '@/lib/db'
import { MACHINE_REQUIRED } from '@/lib/machineMap'
import { canonicalCode } from '@/lib/processCodes'

// ── Column definitions ──────────────────────────────────────────────────────

const ORDERS_COL_WIDTHS_KEY = 'dyeflow_orders_col_widths'
const ORDERS_COLS_SHOWN_KEY = 'dyeflow_orders_cols_shown'
const ORDERS_FILTER_ROW_KEY = 'dyeflow_orders_filter_row'
// optional = hidden until ticked in "▦ Columns" (remembered in this browser)
type Col = { key: string; label: string; defaultWidth: number; optional?: boolean; num?: boolean }
const COLUMNS: Col[] = [
  { key: 'flag',            label: '⚑',               defaultWidth: 38  },
  { key: 'order_number',    label: 'ORDER # · DATE',  defaultWidth: 150 },
  { key: 'created_at',      label: 'TIMESTAMP',       defaultWidth: 140, optional: true },
  { key: 'party',           label: 'PARTY',           defaultWidth: 120 },
  { key: 'sub_party',       label: 'SUB PARTY',       defaultWidth: 150 },
  { key: 'sales_person',    label: 'SALES PERSON',    defaultWidth: 120, optional: true },
  { key: 'article',         label: 'ARTICLE',         defaultWidth: 145 },
  { key: 'blend',           label: 'BLEND',           defaultWidth: 120, optional: true },
  { key: 'width',           label: 'WIDTH',           defaultWidth: 70,  optional: true },
  { key: 'gsm',             label: 'GSM',             defaultWidth: 70,  optional: true },
  { key: 'color',           label: 'COLOR',           defaultWidth: 100 },
  { key: 'lab_no',          label: 'LAB NO.',         defaultWidth: 95  },
  { key: 'lot_no',          label: 'LOT NO.',         defaultWidth: 110 },
  { key: 'challan_no',      label: 'CHALLAN NO.',     defaultWidth: 100, optional: true },
  { key: 'qty_kg',          label: 'QTY (KG)',        defaultWidth: 78,  num: true },
  { key: 'qty_mtr',         label: 'QTY (MTR)',       defaultWidth: 80,  num: true, optional: true },
  { key: 'no_of_taka',      label: 'TAKA',            defaultWidth: 62,  num: true },
  { key: 'type_of_finish',  label: 'FINISH',          defaultWidth: 100, optional: true },
  { key: 'type_of_packing', label: 'PACKING',         defaultWidth: 100, optional: true },
  { key: 'remarks',         label: 'REMARKS',         defaultWidth: 200, optional: true },
  { key: 'hold_approval',   label: 'HOLD/APPROVAL',   defaultWidth: 120, optional: true },
  { key: 'hold_reason',     label: 'HOLD REMARK',     defaultWidth: 150, optional: true },
  { key: 'supervisor',      label: 'SUPERVISOR',      defaultWidth: 110 },
  { key: 'process_route',   label: 'PROCESS ROUTE',   defaultWidth: 180 },
  { key: 'at_now',          label: 'AT NOW',          defaultWidth: 110 },
  { key: 'machine',         label: 'MACHINE',         defaultWidth: 170, optional: true },
  { key: 'delivery',        label: 'DELIVERY DATE',   defaultWidth: 110 },
  { key: 'status',          label: 'STATUS',          defaultWidth: 110, optional: true },
  { key: 'actions',         label: 'ACTIONS',         defaultWidth: 270 },
]

// ── Tabs: work lists (an order can be in more than one, e.g. In process and Ready to split) ──
const OPEN = (o: any) => !['hold', 'done', 'cancelled'].includes(o.status)
const TABS: { key: string; label: string; dot?: boolean }[] = [
  { key: 'all',       label: 'All' },
  { key: 'new',       label: 'New · no supervisor', dot: true },
  { key: 'route',     label: 'Route to confirm' },
  { key: 'ready',     label: 'Ready to split' },
  { key: 'process',   label: 'In process' },
  { key: 'first',     label: '1st batch approval', dot: true },
  { key: 'hold',      label: 'On hold', dot: true },
  { key: 'done',      label: 'Done' },
  { key: 'cancelled', label: 'Cancelled' },
]

// most used reasons in the Main Order sheet
const HOLD_REASONS = ['Lab pending', 'Hold by party', 'Hold by unit', 'Chemical not available', 'Greige missing',
  'Daggi problem', 'Line issue', 'Wait for black programme']
const NOT_OK_REASONS = ['Shade dull', 'Shade off', 'Handfeel', 'Patches', 'Party rejected']
const CANCEL_REASONS = ['Party cancelled', 'Duplicate order', 'Greige not received', 'Wrong entry']
/** a batch that has not started (same rule as the database's df_cancel_order) */
const waitingBatch = (b: any) => b.status === 'pending' && !b.current_process && !b.is_done && !b.sent_at
/** 1st Batch Approval: gate = only one batch may be split until it is approved */
const firstGate = (o: any) => !!o.needs_first_batch && o.first_batch_state !== 'approved'

/** Delivery date = the Final Dispatch date of the factory plan (Date Calculator) */
const deliveryOf = (o: any): string | null => {
  const pd = o.planned_dates || {}
  return pd.FinalDispatch || o.delivery_date || pd.Dispatch || null
}
const ddmm = (iso: string | null | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  return isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })
}
const daysSince = (iso: string | null | undefined) => {
  if (!iso) return null
  const d = new Date(iso); if (isNaN(d.getTime())) return null
  const a = new Date(); a.setHours(0, 0, 0, 0); d.setHours(0, 0, 0, 0)
  return Math.round((a.getTime() - d.getTime()) / 86400000)
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) +
    ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

// Order numbers (DYE<yy>-0001) are assigned by the server when the order is saved.

// ── Status badge ─────────────────────────────────────────────────────────────

const STATUS_MAP: Record<string, { bg: string; color: string; label: string }> = {
  new:          { bg: '#DBEAFE', color: '#1E40AF', label: 'New' },
  assigned:     { bg: '#FEF3C7', color: '#92400E', label: 'Assigned' },
  splitting:    { bg: '#E9D5FF', color: '#6B21A8', label: 'Split & Planned' },
  'in-process': { bg: '#DBEAFE', color: '#1E40AF', label: 'In Process' },
  done:         { bg: '#D1FAE5', color: '#065F46', label: 'Done' },
  hold:         { bg: '#FEE2E2', color: '#991B1B', label: 'On Hold' },
  cancelled:    { bg: '#F3F4F6', color: '#4B5563', label: 'Cancelled' },
}

function StatusBadge({ status }: { status: string }) {
  const b = STATUS_MAP[status] || { bg: '#F3F4F6', color: '#6B7280', label: status }
  return (
    <span style={{ padding: '4px 10px', borderRadius: 4, fontSize: 11,
      fontWeight: 600, background: b.bg, color: b.color, whiteSpace: 'nowrap' }}>
      {b.label}
    </span>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function OrdersPage() {
  const router = useRouter()

  // Data
  const [orders,      setOrders]      = useState<any[]>([])
  const [supervisors, setSupervisors] = useState<any[]>([])
  const [machines,    setMachines]    = useState<any[]>([])
  const [customers,   setCustomers]   = useState<any[]>([])
  const [processList, setProcessList] = useState<any[]>([])
  const [loading,     setLoading]     = useState(true)
  const [saving,      setSaving]      = useState(false)
  const [toast,       setToast]       = useState('')
  const [assigningMap, setAssigningMap] = useState(false)
  const isAdmin = (getCurrentUser()?.role || '').toLowerCase() === 'admin'
  // Admin: back-fill supervisors from the Article → Supervisor Map for orders that have none
  const assignFromMap = async () => {
    setAssigningMap(true)
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'assign_from_map' }) }).then(x => x.json())
      if (!r.ok) { alert('Not done: ' + (r.error || 'Unknown error')); return }
      const miss = r.unknownSupervisor?.length ? ` · supervisor not in Supervisor Master: ${r.unknownSupervisor.join(', ')}` : ''
      alert(`${r.assigned} order${r.assigned === 1 ? '' : 's'} assigned from the map · ${r.noMatch} unassigned order${r.noMatch === 1 ? '' : 's'} with no mapping${miss}`
        + (r.orders?.length ? '\n\n' + r.orders.slice(0, 20).map((o: any) => `${o.order_number} · ${o.article} → ${o.supervisor}`).join('\n') + (r.orders.length > 20 ? `\n… and ${r.orders.length - 20} more` : '') : ''))
      loadAll(true)
    } finally { setAssigningMap(false) }
  }

  // Filters
  const [searchTerm,    setSearchTerm]    = useState('')
  const [statusFilter,  setStatusFilter]  = useState('all')
  const [articleFilter, setArticleFilter] = useState('all')
  const [colFilters,    setColFilters]    = useState<Record<string, string>>({})
  const [tab,           setTab]           = useState('all')
  const [supFilter,     setSupFilter]     = useState('all')   // 'all' | 'none' | supervisor id
  const [priorityOnly,  setPriorityOnly]  = useState(false)
  const [showFilterRow, setShowFilterRow] = useState<boolean>(() => {
    try { return localStorage.getItem(ORDERS_FILTER_ROW_KEY) === '1' } catch { return false }
  })
  // optional columns the user ticked in "▦ Columns"
  const [shownOpt, setShownOpt] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(ORDERS_COLS_SHOWN_KEY) || '[]')) } catch { return new Set() }
  })
  const [colsMenu, setColsMenu] = useState(false)
  // ⋯ menu of one row (fixed position next to the button)
  const [menuFor, setMenuFor] = useState<{ order: any; x: number; y: number } | null>(null)
  // where each order's batches are now (current process of batches not finished) · changes per order
  const [atNow,        setAtNow]        = useState<Record<string, string[]>>({})
  // batches per order (not counting reprocessed originals) and when the first one was made
  const [batchCount,   setBatchCount]   = useState<Record<string, number>>({})
  const [firstSplitAt, setFirstSplitAt] = useState<Record<string, string>>({})
  // ⏸ Hold popup (ids) · ✓ / ✕ 1st batch popup
  const [holdIds,  setHoldIds]  = useState<string[] | null>(null)
  const [fbModal,  setFbModal]  = useState<{ order: any; decision: 'approved' | 'not_ok' } | null>(null)
  const [cancelFor, setCancelFor] = useState<any>(null)
  const [reassignFor, setReassignFor] = useState<any>(null)
  const [changeCounts, setChangeCounts] = useState<Record<string, number>>({})

  // Column widths & resize
  // column widths are remembered in this browser (dragged widths used to vanish on refresh)
  const [colWidths, setColWidths] = useState<Record<string, number>>(() => {
    const defaults = Object.fromEntries(COLUMNS.map(c => [c.key, c.defaultWidth]))
    try {
      const saved = JSON.parse(localStorage.getItem(ORDERS_COL_WIDTHS_KEY) || '{}')
      for (const [k, v] of Object.entries(saved)) if (k in defaults && typeof v === 'number' && v >= 50) defaults[k] = v
    } catch {}
    return defaults
  })
  const [resizing, setResizing] = useState<{ key: string; startX: number; startW: number } | null>(null)

  // Selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  // Bulk action
  const [bulkAction,     setBulkAction]     = useState('')
  const [bulkSupervisor, setBulkSupervisor] = useState('')
  const [bulkStatus,     setBulkStatus]     = useState('')
  const [bulkHoldReason, setBulkHoldReason] = useState('')
  const [showBulkModal,  setShowBulkModal]  = useState(false)

  // Priority drag
  const [priorityMode, setPriorityMode] = useState(false)
  const [autoSplitOrder, setAutoSplitOrder] = useState<any>(null)
  const [dragIdx,      setDragIdx]      = useState<number | null>(null)
  const [dragOver,     setDragOver]     = useState<number | null>(null)

  // Batch allocation map: orderId → allocated kg (to show Fully Splitted)
  const [allocations, setAllocations] = useState<Record<string, number>>({})

  // Modals
  const [modal,         setModal]         = useState<string | null>(null)
  const [selectedOrder, setSelectedOrder] = useState<any>(null)
  const [formData,      setFormData]      = useState<any>({})
  const [splitParts,    setSplitParts]    = useState<any[]>([])

  // ── Load all data ──────────────────────────────────────────────────────────

  // silent = auto-refresh: no spinner, rows update in place
  const loadAll = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    const [ordersRes, supsRes, machRes, custRes, procRes] = await Promise.all([
      getOrders(),
      getSupervisors(),
      getMachines(),
      getCustomers(),
      getProcessList(),
    ])
    if (ordersRes.data)  setOrders(ordersRes.data as any[])
    if (supsRes.data)    setSupervisors(supsRes.data as any[])
    if (machRes.data)    setMachines(machRes.data as any[])
    if (custRes.data)    setCustomers(custRes.data as any[])
    if (procRes.data)    setProcessList(procRes.data as any[])

    // Load batch allocations to determine "Fully Splitted" state, and where the batches are now
    if (ordersRes.data?.length) {
      const [batchRes, chgRes] = await Promise.all([
        fetch('/api/batches?fields=light', { cache: 'no-store' }).then(r => r.json()).catch(() => null),
        fetch('/api/orders?change_counts=1', { cache: 'no-store' }).then(r => r.json()).catch(() => null),
      ])
      if (batchRes?.data) {
        const batchMap: Record<string, number> = {}
        const at: Record<string, string[]> = {}
        const cnt: Record<string, number> = {}
        const first: Record<string, string> = {}
        for (const b of (batchRes.data || [])) {
          if (b.status === 'reprocessed') continue   // its kg is counted on the -R batch
          cnt[b.order_id] = (cnt[b.order_id] || 0) + 1
          if (b.created_at && (!first[b.order_id] || b.created_at < first[b.order_id])) first[b.order_id] = b.created_at
          batchMap[b.order_id] = (batchMap[b.order_id] || 0) + (parseFloat(b.kg) || 0)
          const p = String(b.current_process || '').trim()
          if (p && !['done', 'written-off'].includes(b.status)) {
            const l = (at[b.order_id] = at[b.order_id] || [])
            if (!l.includes(p)) l.push(p)
          }
        }
        setAllocations(batchMap)
        setAtNow(at)
        setBatchCount(cnt)
        setFirstSplitAt(first)
      }
      if (chgRes?.data) setChangeCounts(chgRes.data)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    loadAll()
    const handle = () => loadAll()
    window.addEventListener('dyeflow-db-updated', handle)
    window.addEventListener('dyeflow-refresh',    handle)
    return () => {
      window.removeEventListener('dyeflow-db-updated', handle)
      window.removeEventListener('dyeflow-refresh',    handle)
    }
  }, [loadAll])
  useAutoRefresh(() => loadAll(true))

  useEffect(() => {
    const onNew = () => openNewModal()
    window.addEventListener('dyeflow-new-order', onNew)
    return () => window.removeEventListener('dyeflow-new-order', onNew)
  }, [orders.length])

  // ── Toast ──────────────────────────────────────────────────────────────────

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  // ── Filtered orders ────────────────────────────────────────────────────────

  // Resolves what a column actually displays for an order. machine/supervisor
  // are stored as *_id foreign keys (not the name shown in the table), and
  // process_route is an array of codes shown as names — filtering on the raw
  // o[key] value silently breaks for these three (empty/UUID/code strings
  // never match what's typed into the filter box).
  // Machines per process as the supervisor set them: [{ code: 'S', names: ['LJET-31'] }, { code: 'D', names: ['LJET-22', 'LJET-18'] }]
  // in route order; an order with only the old single machine_id gives one line with no code.
  const machineLines = useCallback((o: any): { code: string; names: string[] }[] => {
    const pm: Record<string, any> = o.process_machines || {}
    const name = (id: string) => machines.find(m => m.id === id)?.name
    const route: string[] = o.process_route || []
    const codes = [...route.filter(c => pm[c]), ...Object.keys(pm).filter(c => !route.includes(c))]
    const lines = codes.map(code => ({ code, names: ((Array.isArray(pm[code]) ? pm[code] : [pm[code]]) as string[]).map(name).filter(Boolean) as string[] }))
      .filter(l => l.names.length)
    if (lines.length) return lines
    const single = o.machine_id && name(o.machine_id)
    return single ? [{ code: '', names: [single] }] : []
  }, [machines])

  const getColumnText = useCallback((o: any, key: string): string => {
    if (key === 'machine') return machineLines(o).map(l => `${l.code} ${l.names.join(' ')}`).join(' ') || ''
    if (key === 'supervisor') return supervisors.find(s => s.id === o.supervisor_id)?.name || ''
    if (key === 'process_route') {
      return (o.process_route || [])
        .map((code: string) => processList.find((p: any) => p.code === code)?.name || code)
        .join(' ')
    }
    if (key === 'at_now') return atText(o)
    if (key === 'delivery') return ddmm(deliveryOf(o))
    if (key === 'status') return STATUS_MAP[o.status]?.label || o.status || ''
    if (key === 'order_number') return `${o.order_number || ''} ${ddmm(o.created_at)}`
    if (key === 'created_at') return fmtDate(o.created_at)
    if (key === 'flag') return o.high_priority ? '⚑' : ''
    return String(o[key] ?? '')
  }, [machines, supervisors, processList, machineLines, atNow])

  const procName = useCallback((code: string) => processList.find((p: any) => p.code === code)?.name || code, [processList])
  // "Dyeing, Finishing" — the processes this order's running batches are at
  function atText(o: any) {
    if (o.status === 'done') return 'Done'
    return (atNow[o.id] || []).map(procName).join(', ')
  }
  const remainingKg = useCallback((o: any) => (parseFloat(o.qty_kg) || 0) - (allocations[o.id] || 0), [allocations])
  const inTab = useCallback((o: any, t: string) => {
    const hasRoute = (o.process_route || []).length > 0
    switch (t) {
      case 'all':       return o.status !== 'cancelled'
      case 'new':       return !o.supervisor_id && OPEN(o)
      case 'route':     return !!o.supervisor_id && !hasRoute && OPEN(o)
      case 'ready':     return !!o.supervisor_id && hasRoute && OPEN(o) && remainingKg(o) >= 0.5
      case 'process':   return ['splitting', 'in-process'].includes(o.status)
      case 'first':     return firstGate(o) && !['done', 'cancelled', 'hold'].includes(o.status)
      case 'hold':      return o.status === 'hold'
      case 'done':      return o.status === 'done'
      case 'cancelled': return o.status === 'cancelled'
    }
    return true
  }, [remainingKg])

  // everything except the tab (tab counts are worked out on this list)
  const baseFiltered = useMemo(() => {
    let list = [...orders]
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase()
      list = list.filter(o =>
        Object.values(o).some(v => String(v ?? '').toLowerCase().includes(q))
        || (supervisors.find(s => s.id === o.supervisor_id)?.name || '').toLowerCase().includes(q)
      )
    }
    if (statusFilter  !== 'all') list = list.filter(o => o.status  === statusFilter)
    if (articleFilter !== 'all') list = list.filter(o => o.article === articleFilter)
    if (supFilter === 'none') list = list.filter(o => !o.supervisor_id)
    else if (supFilter !== 'all') list = list.filter(o => o.supervisor_id === supFilter)
    if (priorityOnly) list = list.filter(o => o.high_priority)
    Object.entries(colFilters).forEach(([key, val]) => {
      if (!val.trim()) return
      const q = val.toLowerCase()
      list = list.filter(o => getColumnText(o, key).toLowerCase().includes(q))
    })
    return list
  }, [orders, searchTerm, statusFilter, articleFilter, supFilter, priorityOnly, colFilters, getColumnText, supervisors])

  const tabCounts = useMemo(() =>
    Object.fromEntries(TABS.map(t => [t.key, baseFiltered.filter(o => inTab(o, t.key)).length]))
  , [baseFiltered, inTab])

  const filtered = useMemo(() => baseFiltered.filter(o => inTab(o, tab)), [baseFiltered, inTab, tab])
  const filteredKg = useMemo(() => filtered.reduce((s, o) => s + (parseFloat(o.qty_kg) || 0), 0), [filtered])

  const visibleCols = useMemo(() => COLUMNS.filter(c => !c.optional || shownOpt.has(c.key)), [shownOpt])
  const toggleCol = (key: string) => setShownOpt(prev => {
    const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key)
    try { localStorage.setItem(ORDERS_COLS_SHOWN_KEY, JSON.stringify([...n])) } catch {}
    return n
  })
  const activeColFilters = Object.values(colFilters).filter(v => v.trim()).length

  // close the ⋯ / Columns menus on outside click, Esc or scroll
  useEffect(() => {
    if (!menuFor && !colsMenu) return
    const openedAt = Date.now()
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      // the scroll that brings the clicked row into view comes just after the click
      if (e.type === 'scroll' && Date.now() - openedAt < 300) return
      if (e.type === 'scroll' && (e.target as HTMLElement | null)?.closest?.('.ord-colsmenu')) return
      const t = e.target as HTMLElement | null
      if (e.type === 'mousedown' && t?.closest?.('.ord-menu, .ord-colsmenu')) return
      setMenuFor(null); setColsMenu(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [menuFor, colsMenu])

  // ⚑ high priority (one order or the ticked ones)
  const setHighPriority = async (ids: string[], value: boolean) => {
    if (!ids.length) return
    setOrders(prev => prev.map(o => ids.includes(o.id) ? { ...o, high_priority: value } : o))
    const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_high_priority', ids, value }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!r.ok) { alert('High priority not saved: ' + (r.error || 'Unknown error')); loadAll(true) }
    else showToast(value ? `⚑ ${ids.length} order${ids.length !== 1 ? 's' : ''} marked high priority` : '⚑ High priority removed')
  }

  // one order from the ⋯ menu: Put on hold uses the same Hold popup as the bulk bar
  const holdOne = (o: any) => setHoldIds([o.id])
  const closeBulk = () => setShowBulkModal(false)
  // ⏸ the Hold popup saves here (one order or the ticked ones)
  const saveHold = async (ids: string[], reason: string, note: string, until: string) => {
    setSaving(true)
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'put_on_hold', ids, reason, note, until }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!r.ok) { alert(`Hold: ${r.done || 0} done${r.error ? '\n\n' + r.error : ''}`); if (!r.done) return }
      else showToast(`⏸ ${ids.length} order${ids.length !== 1 ? 's' : ''} put on hold — ${reason}`)
      setHoldIds(null); deselectAll()
    } finally { setSaving(false); loadAll(true) }
  }
  // ☑ Needs 1st batch approval (⋯ menu)
  const setFirstNeeded = async (o: any, value: boolean) => {
    const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_first_batch_needed', id: o.id, value }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!r.ok) { alert('Not saved: ' + (r.error || 'Unknown error')); return }
    showToast(value ? `${o.order_number}: needs 1st batch approval` : `${o.order_number}: 1st batch approval removed`)
    loadAll(true)
  }
  // 👤 Re-assign an order that is already split (name / steps still to come / start again)
  const saveReassign = async (o: any, body: Record<string, any>) => {
    setSaving(true)
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reassign', id: o.id, ...body }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!r.ok) { alert('Not re-assigned: ' + (r.error || 'Unknown error')); return }
      const d = r.data || {}
      const sup = supervisors.find(s => s.id === body.supervisor_id)?.name || ''
      showToast(body.mode === 'steps' ? `👤 ${o.order_number} → ${sup} · steps changed on ${(d.rerouted || []).length} batch(es)`
        : body.mode === 'restart' ? `👤 ${o.order_number} → ${sup} · ${(d.restarted || []).map((x: any) => x.repair_batch_id).join(', ')} in Repairing`
        : `👤 ${o.order_number} → ${sup}`)
      setReassignFor(null)
    } finally { setSaving(false); loadAll(true) }
  }
  // ✕ Cancel order
  const saveCancel = async (o: any, reason: string, note: string) => {
    setSaving(true)
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel_order', id: o.id, reason, note }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!r.ok) { alert('Not cancelled: ' + (r.error || 'Unknown error')); return }
      const d = r.data || {}
      showToast(d.status === 'cancelled' ? `✕ ${o.order_number} cancelled (${d.cancelled_kg} kg)` : `✕ ${o.order_number}: ${d.cancelled_kg} kg cancelled · ${d.kept_kg} kg goes on`)
      setCancelFor(null)
    } finally { setSaving(false); loadAll(true) }
  }
  // ✓ Approve 1st batch / ✕ Not OK
  const saveFirstDecision = async (o: any, decision: 'approved' | 'not_ok', reason: string, note: string) => {
    setSaving(true)
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'first_batch_decision', id: o.id, decision, reason, note }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!r.ok) { alert('Not saved: ' + (r.error || 'Unknown error')); return }
      showToast(decision === 'approved' ? `✓ 1st batch of ${o.order_number} approved — the rest can be split` : `✕ 1st batch of ${o.order_number} marked not OK`)
      setFbModal(null)
    } finally { setSaving(false); loadAll(true) }
  }
  const releaseOne = async (o: any) => {
    setSaving(true)
    try {
      const { error } = await updateOrderStatus(o.id, 'release')
      if (error) alert('Hold not released: ' + error); else showToast(`✓ ${o.order_number} hold released`)
    } finally { setSaving(false); loadAll() }
  }

  // ⬇ Excel: the orders on screen (this tab + filters), every column
  const exportExcel = async () => {
    const XLSX = await import('xlsx')
    const rows = filtered.map(o => ({
      'Order #': o.order_number || '', 'Order date': o.created_at ? new Date(o.created_at).toLocaleDateString('en-GB') : '',
      'High priority': o.high_priority ? 'Yes' : '', 'Priority #': o.priority || '',
      'Party': o.party || '', 'Sub Party': o.sub_party || '', 'Sales Person': o.sales_person || '',
      'Article': o.article || '', 'Blend': o.blend || '', 'Width': o.width || '', 'GSM': o.gsm || '',
      'Color': o.color || '', 'Lab No.': o.lab_no || '', 'Lot No.': o.lot_no || '', 'Challan No.': o.challan_no || '',
      'Qty (Kg)': parseFloat(o.qty_kg) || 0, 'Qty (Mtr)': parseFloat(o.qty_mtr) || 0, 'Taka': parseInt(o.no_of_taka) || 0,
      'Split (Kg)': Math.round((allocations[o.id] || 0) * 10) / 10,
      'Finish': o.type_of_finish || '', 'Packing': o.type_of_packing || '', 'Remarks': o.remarks || '',
      'Hold/Approval': o.hold_approval || '', 'Hold Remark': o.hold_reason || '', 'Hold note': o.hold_note || '',
      'Hold since': o.hold_since ? new Date(o.hold_since).toLocaleDateString('en-GB') : '',
      'Unhold on': o.hold_until ? o.hold_until.split('-').reverse().join('/') : '',
      'Needs 1st batch approval': o.needs_first_batch ? 'Yes' : '',
      'Cancelled (Kg)': o.cancelled_kg ? Number(o.cancelled_kg) : '', 'Cancel reason': o.cancel_reason || '',
      'Cancelled on': o.cancelled_at ? new Date(o.cancelled_at).toLocaleDateString('en-GB') : '',
      '1st batch': !o.needs_first_batch ? '' : o.first_batch_state === 'approved' ? `Approved ${o.first_batch_at ? new Date(o.first_batch_at).toLocaleDateString('en-GB') : ''}`
        : o.first_batch_state === 'not_ok' ? `Not OK — ${o.first_batch_note || ''}` : (batchCount[o.id] ? 'Waiting approval' : 'Not split yet'),
      'Supervisor': getColumnText(o, 'supervisor'), 'Process Route': (o.process_route || []).join(' → '),
      'At now': atText(o), 'Machine': getColumnText(o, 'machine'),
      'Delivery date': deliveryOf(o) ? new Date(deliveryOf(o) as string).toLocaleDateString('en-GB') : '',
      'Status': STATUS_MAP[o.status]?.label || o.status || '',
    }))
    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Orders')
    const tabName = TABS.find(t => t.key === tab)?.label.replace(/[^A-Za-z0-9]+/g, '-') || 'All'
    XLSX.writeFile(wb, `Orders-${tabName}-${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  useEffect(() => setSelectedIds(new Set()), [filtered.length])

  const uniqueArticles = useMemo(() =>
    [...new Set(orders.map(o => o.article).filter(Boolean))].sort()
  , [orders])

  // ── Column resize ──────────────────────────────────────────────────────────

  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => {
      const diff = e.pageX - resizing.startX
      setColWidths(prev => ({ ...prev, [resizing.key]: Math.max(50, resizing.startW + diff) }))
    }
    const onUp = () => {
      setResizing(null)
      setColWidths(prev => { try { localStorage.setItem(ORDERS_COL_WIDTHS_KEY, JSON.stringify(prev)) } catch {} return prev })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup',  onUp)
    document.body.style.cursor     = 'col-resize'
    document.body.style.userSelect = 'none'
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup',  onUp)
      document.body.style.cursor     = ''
      document.body.style.userSelect = ''
    }
  }, [resizing])

  // ── Bulk selection ─────────────────────────────────────────────────────────

  const toggleSelect = (id: string) =>
    setSelectedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  const selectAll  = () => setSelectedIds(new Set(filtered.map(o => o.id).filter(Boolean)))
  const deselectAll = () => setSelectedIds(new Set())
  const allSelected  = filtered.length > 0 && filtered.every(o => selectedIds.has(o.id))
  const someSelected = selectedIds.size > 0

  // ── Bulk action ─────────────────────────────────────────────────────────────

  const applyBulk = async (actionNow?: string) => {
    const act = actionNow || bulkAction
    if (!act || selectedIds.size === 0) return
    setSaving(true)
    const ids = Array.from(selectedIds)
    const numOf = (id: string) => orders.find(o => o.id === id)?.order_number || id
    // Every call's real result is counted — a failed save is never shown as done
    const report = (label: string, results: { id: string; error: string | null }[]) => {
      const failed = results.filter(r => r.error)
      const okN = results.length - failed.length
      if (!failed.length) { showToast(`✓ ${label}: ${okN} order${okN !== 1 ? 's' : ''}`); return }
      const lines = failed.slice(0, 8).map(f => `• ${numOf(f.id)} — ${f.error}`).join('\n')
      alert(`${label}: ${okN} done, ${failed.length} failed\n\n${lines}${failed.length > 8 ? `\n…and ${failed.length - 8} more` : ''}`)
    }
    const each = async (list: string[], fn: (id: string) => Promise<{ error: string | null }>) =>
      Promise.all(list.map(async id => ({ id, error: (await fn(id)).error })))
    try {
      if (act === 'delete') {
        report('Deleted', await each(ids, id => deleteOrder(id)))
      } else if (act === 'assign' && bulkSupervisor) {
        const sup = supervisors.find(s => s.name === bulkSupervisor)
        if (sup) report(`Assigned to ${bulkSupervisor}`, await each(ids, id => apiAssignSupervisor(id, sup.id)))
      } else if (act === 'hold') {
        const r = await bulkUpdateOrders(ids, { status: 'hold', hold_approval: 'Hold', hold_reason: bulkHoldReason || null })
        if (r.error) alert('Hold not saved: ' + r.error)
        else showToast(`✓ ${ids.length} order${ids.length !== 1 ? 's' : ''} put on hold`)
      } else if (act === 'unhold') {
        const held = ids.filter(id => orders.find(o => o.id === id)?.status === 'hold')
        if (!held.length) showToast('None of the selected orders is on hold')
        else report('Hold released', await each(held, id => updateOrderStatus(id, 'release')))
      }
    } finally {
      setSaving(false)
      setShowBulkModal(false)
      deselectAll()
      setBulkAction('')
      setBulkSupervisor('')
      setBulkStatus('')
      setBulkHoldReason('')
      loadAll()
    }
  }

  // ── Priority drag ───────────────────────────────────────────────────────────

  const handleDrop = async () => {
    if (dragIdx === null || dragOver === null || dragIdx === dragOver) {
      setDragIdx(null); setDragOver(null); return
    }
    const reordered = [...filtered]
    const [moved] = reordered.splice(dragIdx, 1)
    reordered.splice(dragOver, 0, moved)
    setDragIdx(null); setDragOver(null)
    // show the new order straight away; the server then numbers it (one call)
    const pos = new Map(reordered.map((o, i) => [o.id, i]))
    const slots = orders.map((o, i) => pos.has(o.id) ? i : -1).filter(i => i >= 0)
    setOrders(prev => {
      const next = [...prev]
      slots.forEach((slot, k) => { next[slot] = reordered[k] })
      return next
    })
    setSaving(true)
    try {
      const res = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reorder', ids: reordered.map(o => o.id) }) })
        .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!res.ok) alert('Priority not saved: ' + (res.error || 'Unknown error'))
    } finally {
      setSaving(false)
      loadAll()
    }
  }

  // ── Modal openers ───────────────────────────────────────────────────────────

  const openNewModal = () => {
    setFormData({
      order_number:    '',   // assigned by the server on save
      party: '', article: '', color: '', blend: '', width: '', gsm: '',
      lab_no: '', lot_no: '', challan_no: '',
      qty_kg: '', qty_mtr: '', no_of_taka: '',
      type_of_finish: '', type_of_packing: '',
      hold_approval: '', hold_reason: '', remarks: '',
      sub_party: '', sales_person: '',
    })
    setModal('new')
  }

  const openEditModal  = (o: any) => { setSelectedOrder(o); setFormData({ ...o }); setModal('edit') }
  const openViewModal  = (o: any) => { setSelectedOrder(o); setModal('view') }
  const openAssignModal = (o: any) => { setSelectedOrder(o); setModal('assign') }
  const openSplitModal = async (o: any) => {
    // Attach machines list so SplitModal can show machine picker
    const enriched = { ...o, _machines: machines }
    setSelectedOrder(enriched)
    try {
      const res = await fetch(`/api/batches?order_id=${o.id}`, { cache: 'no-store' })
      const data = await res.json()
      const existingBatches: any[] = data.data || []
      const allocatedKg  = existingBatches.reduce((sum: number, b: any) => sum + (b.status === 'reprocessed' ? 0 : (parseFloat(b.kg) || 0)), 0)
      const totalKg      = parseFloat(o.qty_kg)    || 0
      const totalMtr     = parseFloat(o.qty_mtr)   || 0
      const totalTaka    = parseInt(o.no_of_taka)  || 0
      const remainingKg  = Math.max(0, totalKg - allocatedKg)
      // Calculate proportional mtr and taka for the remaining qty
      const ratio        = totalKg > 0 ? remainingKg / totalKg : 0
      const remainingMtr = Math.round(totalMtr  * ratio)
      const remainingTaka= Math.round(totalTaka * ratio)
      // Tell the modal how much is already split so "Remaining after save" is right
      setSelectedOrder({ ...enriched, _allocatedKg: allocatedKg, _existingBatchCount: existingBatches.length,
        _firstOnly: firstGate(o) && existingBatches.filter((b: any) => b.status !== 'reprocessed').length === 0 })
      const pm: Record<string, string[]> = o.process_machines || {}
      const primaryMachineId = (() => {
        // Get first machine from process_machines
        for (const ids of Object.values(pm)) {
          if ((ids as string[]).length) return (ids as string[])[0]
        }
        return o.machine_id || ''
      })()
      // Sub Prod No.: an imported order's "Sub Prod: P-xxxx-A" goes into batch 1 of its first split
      const subProd = existingBatches.length ? '' : (subProdFromRemarks(o.remarks) || '')
      setSplitParts([{ kg: remainingKg, mtr: remainingMtr, taka: remainingTaka, machine_id: primaryMachineId, sub_prod_no: subProd }])
    } catch {
      setSplitParts([{ kg: o.qty_kg, mtr: o.qty_mtr || 0, taka: o.no_of_taka || 0, sub_prod_no: '' }])
    }
    setModal('split')
  }

  // ── Save order ─────────────────────────────────────────────────────────────

  const saveOrder = async () => {
    if (formData.hold_approval === 'Hold' && !formData.hold_reason) {
      alert('Please enter hold remark.'); return
    }
    setSaving(true)
    try {
      // Strip nested join objects — PostgREST rejects 'supervisors'/'machines' as unknown columns
      const {
        supervisors: _s, machines: _m,
        supervisor:  _sv, machine:  _mc,
        ...cleanData
      } = formData

      // Hold is released only when this order WAS marked "Hold" and the
      // dropdown was changed away from it — editing anything else on a held
      // order keeps it on hold.
      const releasingHold = modal === 'edit' && selectedOrder?.status === 'hold'
        && selectedOrder?.hold_approval === 'Hold' && cleanData.hold_approval !== 'Hold'
      const payload = {
        ...cleanData,
        qty_kg:     parseFloat(cleanData.qty_kg)   || 0,
        qty_mtr:    parseFloat(cleanData.qty_mtr)  || 0,
        no_of_taka: parseInt(cleanData.no_of_taka) || 0,
        // Hold chosen → 'hold'; Hold removed → back to assigned/new
        // (the server then moves it on to where its batches really are)
        status: cleanData.hold_approval === 'Hold' ? 'hold'
               : modal === 'new' ? 'new'
               : releasingHold ? (cleanData.supervisor_id ? 'assigned' : 'new')
               : cleanData.status,
        ...(releasingHold ? { hold_reason: null } : {}),
        process_route: cleanData.process_route || [],
      }
      if (modal === 'new') {
        const { order_number: _ignored, ...newPayload } = payload
        const { data: created, error } = await createOrder(newPayload)
        if (error) { alert('Error: ' + error); return }
        showToast(`✓ Order ${created?.order_number || ''} created`)
      } else if (modal === 'edit' && selectedOrder) {
        // Send only the fields that were changed in the popup, so saving can't
        // overwrite what someone else changed meanwhile (status, route, …)
        const norm = (x: any) => (x === undefined || x === null || x === ''
            || (Array.isArray(x) && !x.length) || (typeof x === 'object' && !Array.isArray(x) && !Object.keys(x).length)) ? null
          : (typeof x === 'number' || (typeof x === 'string' && x.trim() !== '' && !isNaN(Number(x)))) ? Number(x)
          : typeof x === 'object' ? JSON.stringify(x) : x
        const changed: Record<string, any> = {}
        for (const [k, val] of Object.entries(payload)) {
          if (norm(val) !== norm((selectedOrder as any)[k])) changed[k] = val
        }
        if (!Object.keys(changed).length) { showToast('No changes'); setModal(null); setSelectedOrder(null); return }
        const { error } = await updateOrder(selectedOrder.id, changed)
        if (error) { alert('Error: ' + error); return }
        showToast('✓ Order updated')
      }
      setModal(null); setSelectedOrder(null); loadAll()
    } finally { setSaving(false) }
  }

  // ── Assign supervisor ──────────────────────────────────────────────────────

  const doAssign = async (supervisorName: string) => {
    if (!supervisorName || !selectedOrder) { alert('Please select a supervisor.'); return }
    const sup = supervisors.find(s => s.name === supervisorName)
    if (!sup) { alert('Supervisor not found.'); return }
    setSaving(true)
    try {
      const { error } = await apiAssignSupervisor(selectedOrder.id, sup.id)
      if (error) { alert('Error: ' + error); return }
      showToast('✓ Supervisor assigned')
      setModal(null); setSelectedOrder(null); loadAll()
    } finally { setSaving(false) }
  }

  // ── Save splits ────────────────────────────────────────────────────────────

  // ── Bulk Full Split — full split all selected orders at once ──────────────
  const doBulkFullSplit = async () => {
    const gated     = filtered.filter(o => selectedIds.has(o.id) && (o.process_route || []).length > 0 && firstGate(o))
    const toProcess = filtered.filter(o => selectedIds.has(o.id) && (o.process_route || []).length > 0 && !firstGate(o))
    const skipped   = filtered.filter(o => selectedIds.has(o.id) && !(o.process_route || []).length)
    const gatedTxt = gated.length ? ' (' + gated.length + ' skipped — need 1st batch approval: ' + gated.map(o => o.order_number).join(', ') + ')' : ''
    if (toProcess.length === 0) {
      alert(gated.length ? 'Nothing to Full Split.' + gatedTxt : 'No selected orders have a route assigned. Assign routes first.')
      return
    }
    const msg = 'Full Split ' + toProcess.length + ' order(s) as single batches?' +
      (skipped.length > 0 ? ' (' + skipped.length + ' skipped — no route assigned)' : '') + gatedTxt
    if (!confirm(msg)) return
    setSaving(true)
    let done = 0, failed = 0
    try {
      for (const order of toProcess) {
        const allocated = allocations[order.id] || 0
        const remaining = (parseFloat(order.qty_kg) || 0) - allocated
        if (remaining < 0.5) { done++; continue }
        try {
          const res = await fetch('/api/batches', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'full_split',
              order_id:      order.id,
              order_number:  order.order_number,
              qty_kg:        remaining,
              qty_mtr:       order.qty_mtr    || 0,
              no_of_taka:    order.no_of_taka || 0,
              machine_id:    order.machine_id || null,
              process_route: order.process_route || [],
            }),
          }).then(r => r.json())
          if (res.ok) done++; else failed++
        } catch { failed++ }
      }
      showToast(
        done + ' order(s) Full Split successfully' +
        (failed  > 0 ? ', ' + failed  + ' failed'  : '') +
        (skipped.length > 0 ? ', ' + skipped.length + ' skipped (no route)' : '')
      )
      deselectAll()
      loadAll()
    } finally { setSaving(false) }
  }

  // ── Full Split — one click creates single batch with full order qty ────────
  const doFullSplit = async (order: any) => {
    if (!order.process_route?.length) { alert('Route not assigned yet.'); return }
    if (firstGate(order)) { alert(`${order.order_number} needs the 1st batch approved first — use Split or Auto Split to make only the 1st batch.`); return }
    const allocatedKg = allocations[order.id] || 0
    const remaining   = (parseFloat(order.qty_kg) || 0) - allocatedKg
    if (remaining < 0.5) {
      showToast('Order is already fully splitted'); return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/batches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action:        'full_split',
          order_id:      order.id,
          order_number:  order.order_number,
          qty_kg:        remaining,
          qty_mtr:       order.qty_mtr    || 0,
          no_of_taka:    order.no_of_taka || 0,
          machine_id:    order.machine_id || null,
          process_route: order.process_route || [],
        }),
      })
      const data = await res.json()
      if (!data.ok) { alert('Error: ' + (data.error || 'Unknown')); return }
      showToast(`✓ ${order.order_number} fully splitted as 1 batch`)
      // Update just this order's allocation + status in place instead of a full
      // loadAll() (which re-fetches orders/supervisors/machines/customers/
      // processList/allocations all at once). Matters most when clicking Full
      // Split on several orders back to back — a full reload per click is what
      // causes the visible "blink" each time.
      setAllocations(prev => ({ ...prev, [order.id]: allocatedKg + remaining }))
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status: 'splitting' } : o))
    } catch (err: any) { alert('Network error: ' + err.message) }
    finally { setSaving(false) }
  }

  const saveSplits = async () => {
    if (!selectedOrder) return
    const totalNewKg = splitParts.reduce((s, p) => s + (parseFloat(p.kg) || 0), 0)
    if (totalNewKg <= 0) { alert('Please enter batch quantities.'); return }
    setSaving(true)
    try {
      // Fetch existing batches to get correct starting batch number
      const existRes = await fetch(`/api/batches?order_id=${selectedOrder.id}`, { cache: 'no-store' })
      const existData = await existRes.json()
      const existingBatches: any[] = existData.data || []
      const allocatedKg = existingBatches.reduce((sum: number, b: any) => sum + (b.status === 'reprocessed' ? 0 : (parseFloat(b.kg) || 0)), 0)
      const remainingKg = Math.max(0, (parseFloat(selectedOrder.qty_kg) || 0) - allocatedKg)
      if (totalNewKg > remainingKg + 0.5) {
        if (!confirm(`New batches total ${totalNewKg} Kg but only ${remainingKg.toFixed(1)} Kg remaining. Save anyway?`)) {
          setSaving(false); return
        }
      }
      // Batch IDs are assigned by the server (continuing after existing batches).
      // Machine per process: one-machine processes automatic, two-machine
      // processes as picked in the split screen (default: first machine).
      const pmOrder: Record<string, string[]> = selectedOrder.process_machines || {}
      const routeOrder: string[] = selectedOrder.process_route || []
      const buildMap = (p: any) => {
        const map: Record<string, string> = {}
        for (const [code, ids] of Object.entries(pmOrder)) {
          const list = (ids as string[]).filter(Boolean)
          if (!list.length) continue
          map[code] = list.length > 1 && p.pm?.[code] && list.includes(p.pm[code]) ? p.pm[code] : list[0]
        }
        return map
      }
      const firstMachine = (map: Record<string, string>) =>
        routeOrder.map(c => map[c]).find(Boolean) || Object.values(map)[0] || ''
      const batches = splitParts.map((p) => ({
        process_machine_map: buildMap(p),
        kg:         parseFloat(p.kg)  || 0,
        mtr:         parseFloat(p.mtr) || 0,
        taka:        parseInt(p.taka)  || 0,
        // Use per-batch machine selection if available, else fall back to order's primary machine
        machine_id:  firstMachine(buildMap(p)) || p.machine_id || selectedOrder.machine_id || null,
        sub_prod_no: cleanSubProd(p.sub_prod_no),
      }))
      const { error, cancelled } = await createSplitsAsking(selectedOrder.id, batches, selectedOrder.process_route || [])
      if (cancelled) return
      if (error) { alert('Error: ' + error); return }
      showToast(`✓ ${batches.length} batch${batches.length > 1 ? 'es' : ''} created`)
      setModal(null); setSelectedOrder(null); setSplitParts([]); loadAll()
    } finally { setSaving(false) }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  // Only blank the page on the true first load; saveOrder/doAssign/
  // doBulkFullSplit/saveSplits/applyBulk all call loadAll() again afterward
  // (doFullSplit is the one exception — it updates state locally instead,
  // see above — but every other action here still does a real reload).
  if (loading && orders.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>
      Loading orders…
    </div>
  )

  return (
    <div className="content" style={{ display: 'flex', flexDirection: 'column',
      height: 'calc(100vh - 42px)', padding: '12px 20px 0', gap: 0 }}>

      {/* ── Tabs + Import / New ── */}
      <div className="ord-top">
        <div className="ord-tabs">
          {TABS.map(t => (
            <button key={t.key} className={'ord-tab' + (tab === t.key ? ' cur' : '')} onClick={() => setTab(t.key)}>
              <b>{tabCounts[t.key] ?? 0}</b>{t.label}
              {t.dot && (tabCounts[t.key] ?? 0) > 0 && <span className="ord-dot" />}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
          <button className="edit-only ord-btn" onClick={() => router.push('/import')}>📄 Import Excel</button>
          <button className="edit-only ord-btn pri" onClick={openNewModal}>+ New order</button>
        </div>
      </div>

      {/* ── Toolbar ── */}
      <div className="ord-bar">
        <input
          value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
          placeholder="Search order no, party, sub party, article, colour, lot, challan…"
          className="ord-search" />
        <button className={'ord-btn' + (showFilterRow || activeColFilters ? ' on' : '')}
          title="Show / hide the filter box under every column heading"
          onClick={() => setShowFilterRow(v => { try { localStorage.setItem(ORDERS_FILTER_ROW_KEY, v ? '0' : '1') } catch {} return !v })}>
          ⏷ Filter{activeColFilters ? ` (${activeColFilters})` : ''}
        </button>
        {activeColFilters > 0 && <button className="ord-btn" onClick={() => setColFilters({})} title="Clear column filters">✕</button>}
        <select value={supFilter} onChange={e => setSupFilter(e.target.value)} className="ord-sel">
          <option value="all">Supervisor: All</option>
          <option value="none">— no supervisor —</option>
          {supervisors.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={articleFilter} onChange={e => setArticleFilter(e.target.value)} className="ord-sel">
          <option value="all">Article: All</option>
          {uniqueArticles.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
        <button className={'ord-btn' + (priorityOnly ? ' on' : '')} onClick={() => setPriorityOnly(v => !v)}
          title="Only orders marked ⚑ high priority">⚑ Priority only</button>
        <button className={'edit-only ord-btn' + (priorityMode ? ' purple' : '')} onClick={() => setPriorityMode(m => !m)}>
          {priorityMode ? '✔ Priority Mode' : '↕ Set Priority'}
        </button>
        {isAdmin && (
          <button className="ord-btn" onClick={assignFromMap} disabled={assigningMap}
            title="Give every open order that has no supervisor the one from Setup → Article → Supervisor Map">
            {assigningMap ? '…' : '👤 Assign from map'}
          </button>
        )}
        <span className="ord-meta"><b>{filtered.length}</b> order{filtered.length === 1 ? '' : 's'} · <b>{Math.round(filteredKg).toLocaleString('en-IN')}</b> kg</span>
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn' + (colsMenu ? ' on' : '')} onClick={() => setColsMenu(v => !v)}>▦ Columns</button>
          {colsMenu && (
            <div className="ord-colsmenu">
              <div className="ord-mhead">Extra columns</div>
              {COLUMNS.filter(c => c.optional).map(c => (
                <label key={c.key}>
                  <input type="checkbox" checked={shownOpt.has(c.key)} onChange={() => toggleCol(c.key)} />
                  {c.label.charAt(0) + c.label.slice(1).toLowerCase()}
                </label>
              ))}
            </div>
          )}
        </div>
        <button className="ord-btn" onClick={exportExcel} title="Download the orders on screen as an Excel file">⬇ Excel</button>
        <RefreshStamp style={{ marginLeft: 2 }} />
        <button onClick={() => loadAll()} title="Refresh" className="ord-btn">⟳</button>
      </div>

      {/* ── Toast ── */}
      {toast && (
        <div style={{ flexShrink: 0, background: 'var(--success-light)', color: 'var(--success)',
          border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px',
          marginBottom: 8, fontSize: 13, fontWeight: 600 }}>
          {toast}
        </div>
      )}

      {/* ── Bulk action bar ── */}
      {someSelected && !showBulkModal && !holdIds && (
        <div className="edit-only" style={{ flexShrink: 0, background: 'var(--accent-light)',
          border: '1px solid var(--accent)', borderRadius: 8, padding: '8px 14px',
          marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)' }}>
            {selectedIds.size} selected
          </span>
          <button onClick={deselectAll} className="xs">Clear</button>
          <button onClick={allSelected ? deselectAll : selectAll} className="xs">
            {allSelected ? 'Deselect All' : `Select All ${filtered.length}`}
          </button>
          <div style={{ width: 1, height: 20, background: 'var(--border-light)' }} />
          <button className="small" style={{ background: 'var(--accent)', color: '#fff', border: 'none' }}
            onClick={() => { setBulkAction('assign'); setShowBulkModal(true) }}>
            👤 Assign Supervisor
          </button>
          <button className="small danger" onClick={() => setHoldIds(Array.from(selectedIds))}>
            ⏸ Put on Hold
          </button>
          <button className="small success"
            onClick={() => applyBulk('unhold')}>
            ✅ Release Hold
          </button>
          <button
            className="small"
            style={{ background:'#7C3AED', color:'#fff', border:'none', cursor:'pointer', fontWeight:700 }}
            onClick={doBulkFullSplit}
            disabled={saving}>
            ⚡ Full Split All ({selectedIds.size})
          </button>
          <button className="small" onClick={() => setHighPriority(Array.from(selectedIds), true)}>⚑ High priority</button>
          <button className="small" onClick={() => setHighPriority(Array.from(selectedIds), false)}>⚐ Remove priority</button>
          <div style={{ width: 1, height: 20, background: 'var(--border-light)' }} />
          <button className="small danger" onClick={() => { setBulkAction('delete'); setShowBulkModal(true) }}>
            🗑 Delete
          </button>
        </div>
      )}

      {/* ── Table ── */}
      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', borderRadius: 10,
        border: '1px solid var(--border-light)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, overflow: 'auto' }}>
          <table className="ord-grid" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: 38 }} />
              {visibleCols.map(c => <col key={c.key} style={{ width: colWidths[c.key] }} />)}
            </colgroup>
            <thead>
              {/* Header row */}
              <tr className="h">
                <th style={{ textAlign: 'center' }}>
                  <input type="checkbox" checked={allSelected}
                    ref={el => { if (el) el.indeterminate = someSelected && !allSelected }}
                    onChange={() => allSelected ? deselectAll() : selectAll()}
                    style={{ width: 14, height: 14, cursor: 'pointer', accentColor: 'var(--accent)' }} />
                </th>
                {visibleCols.map(col => (
                  <th key={col.key} className={(col.key === 'actions' ? 'stkR ' : '') + (col.num ? 'num' : '')}
                    title={col.key === 'flag' ? 'High priority' : col.key === 'delivery' ? 'Final Dispatch date of the plan (Date Calculator) — red when passed'
                      : col.key === 'at_now' ? 'The processes this order’s running batches are at' : undefined}
                    >
                    {col.label}
                    {col.key !== 'flag' && (
                      <div className="ord-rz" onMouseDown={e => {
                        e.preventDefault()
                        setResizing({ key: col.key, startX: e.pageX, startW: colWidths[col.key] })
                      }} />
                    )}
                  </th>
                ))}
              </tr>
              {/* Filter row (⏷ Filter) */}
              {(showFilterRow || activeColFilters > 0) && (
                <tr className="f">
                  <th />
                  {visibleCols.map(col => (
                    <th key={`f-${col.key}`} className={col.key === 'actions' ? 'stkR' : ''}>
                      {col.key !== 'actions' && col.key !== 'flag' && (
                        <input value={colFilters[col.key] || ''} placeholder="Filter…"
                          onChange={e => setColFilters(p => ({ ...p, [col.key]: e.target.value }))} />
                      )}
                    </th>
                  ))}
                </tr>
              )}
            </thead>

            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1}
                    style={{ padding: 48, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 14 }}>
                    {orders.length === 0
                      ? 'No orders yet. Click "+ New order" to get started.'
                      : `No orders in "${TABS.find(t => t.key === tab)?.label}" with these filters.`}
                  </td>
                </tr>
              ) : filtered.map((order, idx) => {
                const sup     = supervisors.find(s => s.id === order.supervisor_id)
                const machLines = machineLines(order)
                const selected = selectedIds.has(order.id)
                const isHold = order.status === 'hold'
                const route: string[] = order.process_route || []
                const at = atNow[order.id] || []
                const firstAt = route.findIndex(c => at.includes(c))
                const deliv = deliveryOf(order)
                const late = deliv && order.status !== 'done' ? (daysSince(deliv) || 0) : 0
                const age = daysSince(order.created_at)
                const nChg = changeCounts[order.order_number] || 0
                const nBatches = batchCount[order.id] || 0
                const waitDays = daysSince(firstSplitAt[order.id])
                const gate = firstGate(order)
                const holdDue = isHold && !!order.hold_until && (daysSince(order.hold_until) || 0) > 0
                const isCancelled = order.status === 'cancelled'
                const cls = [selected ? 'ord-sel' : '', isHold ? 'ord-hold' : '', isCancelled ? 'ord-cancel' : '',
                  dragOver === idx && dragIdx !== idx ? 'ord-over' : '', idx % 2 ? 'odd' : ''].filter(Boolean).join(' ')
                const cell = (key: string): React.ReactNode => {
                  switch (key) {
                    case 'flag': return (
                      <button className={'ord-flag' + (order.high_priority ? ' on' : '')}
                        title={order.high_priority ? 'High priority — click to remove' : 'Mark high priority'}
                        onClick={() => setHighPriority([order.id], !order.high_priority)}>
                        {order.high_priority ? '⚑' : '⚐'}
                      </button>)
                    case 'order_number': return (<>
                      <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, color: 'var(--accent)' }}>{order.order_number || '-'}</span>
                        {nChg > 0 && (
                          <button className="ord-chg" title="Changes after the order was made — click to see"
                            onClick={() => openViewModal(order)}>✎ {nChg}</button>
                        )}
                      </div>
                      <div className="ord-tiny">{ddmm(order.created_at)}{age !== null ? ` · ${age} d` : ''}</div>
                      {isHold && (<>
                        <div className="ord-holdline">
                          ⏸ On hold{order.hold_reason ? ` · ${order.hold_reason}` : ''}
                          {order.hold_since ? ` · since ${ddmm(order.hold_since)}` : ''}
                          {order.hold_until && (holdDue
                            ? <> · <span className="ord-chip bad">unhold was {ddmm(order.hold_until)}</span></>
                            : ` · unhold on ${ddmm(order.hold_until)}`)}
                        </div>
                        {order.hold_note && <div className="ord-tiny" style={{ whiteSpace: 'normal' }}>{order.hold_note}</div>}
                      </>)}
                      {order.cancelled_at && (
                        <div className="ord-cancelline" title={[order.cancel_note, order.cancelled_by ? `by ${order.cancelled_by}` : ''].filter(Boolean).join(' · ')}>
                          ✕ {isCancelled ? 'Cancelled' : `${Number(order.cancelled_kg || 0)} kg cancelled`}{order.cancel_reason ? ` · ${order.cancel_reason}` : ''} · {ddmm(order.cancelled_at)}
                        </div>
                      )}
                      {order.needs_first_batch && !isCancelled && (
                        <div style={{ marginTop: 3 }} className="ord-wrapchip">
                          {order.first_batch_state === 'approved'
                            ? <span className="ord-chip ok" title={order.first_batch_note || ''}>1st batch approved {ddmm(order.first_batch_at)}</span>
                            : order.first_batch_state === 'not_ok'
                            ? <span className="ord-chip bad" title={order.first_batch_note || ''}>1st batch not OK{order.first_batch_note ? ` · ${String(order.first_batch_note).split(' — ')[0]}` : ''}</span>
                            : nBatches > 0
                            ? <span className="ord-chip warn">1st batch waiting{waitDays !== null ? ` · ${waitDays} d` : ''}</span>
                            : <span className="ord-chip warn">1st batch approval</span>}
                        </div>
                      )}
                    </>)
                    case 'created_at': return <span className="ord-tiny">{fmtDate(order.created_at)}</span>
                    case 'party': return order.party ? (
                      <a href={`/party/${encodeURIComponent(order.party)}`} className="ord-party">{order.party}</a>
                    ) : '-'
                    case 'sub_party': return <span style={{ color: 'var(--text-secondary)' }}>{order.sub_party || '-'}</span>
                    case 'article': return <span style={{ fontWeight: 500 }}>{order.article || '-'}</span>
                    case 'lab_no': return <LabNoCell value={order.lab_no} />
                    case 'qty_kg': return <b>{order.qty_kg || '-'}</b>
                    case 'remarks': return <span title={order.remarks || ''}>{order.remarks || '-'}</span>
                    case 'hold_approval': return order.hold_approval === 'Hold'
                      ? <span className="ord-chip bad">Hold</span>
                      : order.hold_approval === '1st Batch Approval' ? <span className="ord-chip warn">1st Batch</span> : '-'
                    case 'hold_reason': return <span title={order.hold_reason || ''}>{order.hold_reason || '-'}</span>
                    case 'supervisor': return sup?.name || (isCancelled ? <span className="ord-nil">—</span> : <span className="ord-chip bad">no supervisor</span>)
                    case 'process_route': return route.length ? (
                      <span className="ord-route">
                        {route.map((code, i) => (
                          <span key={i} title={procName(code)}
                            className={order.status === 'done' || (firstAt >= 0 && i < firstAt) ? 'done' : at.includes(code) ? 'now' : ''}>
                            {code}
                          </span>
                        ))}
                      </span>
                    ) : <span className="ord-nil">—</span>
                    case 'at_now': { const t = atText(order); return t ? <span>{order.status === 'done' ? t : `at ${t}`}</span> : <span className="ord-nil">—</span> }
                    case 'machine': return machLines.map(l => (
                      <div key={l.code} style={{ display: 'flex', gap: 4, alignItems: 'flex-start', marginBottom: 3, flexWrap: 'wrap' }}>
                        {l.code && <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', minWidth: 18 }}>{l.code}</span>}
                        {l.names.map(n => (
                          <span key={n} style={{ background: 'var(--purple-light)', color: 'var(--purple)',
                            padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, whiteSpace: 'normal' }}>{n}</span>
                        ))}
                      </div>
                    ))
                    case 'delivery': return deliv ? (<>
                      {ddmm(deliv)}{' '}
                      {late > 0 && <span className="ord-chip bad">{late} d late</span>}
                    </>) : <span className="ord-nil">—</span>
                    case 'status': return <StatusBadge status={order.status || 'new'} />
                    case 'actions': {
                      const hasRoute = route.length > 0
                      const qtyKg = parseFloat(order.qty_kg) || 0
                      const isFull = qtyKg > 0 && (qtyKg - (allocations[order.id] || 0)) < 0.5
                      return (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                          {priorityMode && (
                            <span title="Drag to reorder"
                              style={{ cursor: 'grab', fontSize: 16, color: 'var(--purple)', padding: '0 4px' }}>⠿</span>
                          )}
                          {typeof order.priority === 'number' && order.priority > 0 && (
                            <span style={{ fontSize: 10, fontWeight: 700,
                              background: 'var(--purple-light)', color: 'var(--purple)',
                              padding: '2px 6px', borderRadius: 10 }}>#{order.priority}</span>
                          )}
                          {!order.supervisor_id && !isCancelled && (
                            <button className="xs primary edit-only" onClick={() => openAssignModal(order)}>👤 Assign</button>
                          )}
                          {gate && nBatches > 0 && order.supervisor_id && hasRoute && !isHold && (<>
                            <button className="xs success edit-only" style={{ fontWeight: 700 }}
                              onClick={() => setFbModal({ order, decision: 'approved' })}>✓ Approve 1st batch</button>
                            <button className="xs danger edit-only" onClick={() => setFbModal({ order, decision: 'not_ok' })}>✕ Not OK</button>
                            {!isFull && <span className="ord-lock">🔒 {Math.round((qtyKg - (allocations[order.id] || 0)) * 10) / 10} kg locked</span>}
                          </>)}
                          {order.supervisor_id && hasRoute && !isCancelled && !(gate && nBatches > 0) && (isFull ? (
                            <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px',
                              background: 'var(--success-light)', color: 'var(--success)',
                              borderRadius: 4, border: '1px solid var(--success)', whiteSpace: 'nowrap' }}>
                              ✅ Fully Splitted
                            </span>
                          ) : (<>
                            <button className="xs primary edit-only" onClick={() => openSplitModal(order)}>Split</button>
                            <button className="xs edit-only" title="Equal batches sized for the Dyeing machine (Machine calculation sheet)"
                              style={{ background: '#0F766E', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 600 }}
                              onClick={() => setAutoSplitOrder({ ...order, _firstOnly: gate && nBatches === 0 })}>
                              🧮 Auto Split
                            </button>
                            <button className="xs edit-only"
                              style={{ background: '#7C3AED', color: '#fff', border: 'none', cursor: gate ? 'not-allowed' : 'pointer', fontWeight: 600 }}
                              title={gate ? '1st batch approval: Split or Auto Split makes only the 1st batch — Full Split would put the whole order in one batch' : undefined}
                              onClick={() => doFullSplit(order)}
                              disabled={saving || gate}>
                              ⚡ Full Split
                            </button>
                          </>))}
                          {order.supervisor_id && !hasRoute && !isCancelled && <span className="ord-tiny">route to confirm</span>}
                          <button className="xs ord-more" title="More"
                            onClick={e => {
                              const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                              setColsMenu(false)
                              setMenuFor(m => m?.order.id === order.id ? null : { order, x: r.right, y: r.bottom })
                            }}>⋯</button>
                        </div>
                      )
                    }
                  }
                  const v = order[key]
                  return v === null || v === undefined || v === '' ? '-' : String(v)
                }
                return (
                  <tr key={order.id || idx} className={cls}
                    draggable={priorityMode}
                    onDragStart={priorityMode ? () => setDragIdx(idx) : undefined}
                    onDragEnter={priorityMode ? () => setDragOver(idx) : undefined}
                    onDragOver={priorityMode  ? e => e.preventDefault() : undefined}
                    onDrop={priorityMode      ? handleDrop : undefined}
                    onDragEnd={priorityMode   ? () => { setDragIdx(null); setDragOver(null) } : undefined}
                    style={{
                      outline: dragOver === idx && dragIdx !== idx ? '2px solid var(--purple)' : 'none',
                      opacity: dragIdx === idx ? 0.4 : 1,
                      cursor:  priorityMode ? 'grab' : 'default',
                    }}>
                    <td className="ck" onClick={e => { if (e.target === e.currentTarget) toggleSelect(order.id) }}>
                      <input type="checkbox" checked={selected} onChange={() => toggleSelect(order.id)}
                        style={{ width: 14, height: 14, cursor: 'pointer', accentColor: 'var(--accent)' }} />
                    </td>
                    {visibleCols.map(c => (
                      <td key={c.key} className={(c.key === 'actions' ? 'stkR ' : '') + (c.num ? 'num' : '')}>{cell(c.key)}</td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="ord-legend">
        ⚑ high priority · ↕ Set Priority = drag rows to order them · Route: <span className="ord-route"><span className="done">H</span><span className="now">D</span><span>F</span></span> done / where its batches are now / still to come ·
        Delivery date = Final Dispatch, red when passed · ✎ n = changes after the order was made
      </div>

      {/* ── ⋯ menu of one order ── */}
      {menuFor && (() => {
        const o = orders.find(x => x.id === menuFor.order.id) || menuFor.order
        const left = Math.max(8, Math.min(menuFor.x - 240, window.innerWidth - 250))
        const top = menuFor.y + 4 + 260 > window.innerHeight ? Math.max(8, menuFor.y - 270) : menuFor.y + 4
        const go = (fn: () => void) => () => { setMenuFor(null); fn() }
        return (
          <div className="ord-menu" style={{ left, top }}>
            <button onClick={go(() => openViewModal(o))}>👁 View details · changes</button>
            {o.status !== 'cancelled' && (<>
            <button className="edit-only" onClick={go(() => openEditModal(o))}>✎ Edit order</button>
            <button className="edit-only" onClick={go(() => (batchCount[o.id] || 0) > 0 ? setReassignFor(o) : openAssignModal(o))}>👤 {o.supervisor_id ? 'Re-assign supervisor' : 'Assign supervisor'}</button>
            <button className="edit-only" onClick={go(() => setHighPriority([o.id], !o.high_priority))}>
              {o.high_priority ? '⚐ Remove high priority' : '⚑ Mark high priority'}
            </button>
            {firstGate(o) && (batchCount[o.id] || 0) > 0 && o.status !== 'hold' && (<>
              <button className="edit-only ok" onClick={go(() => setFbModal({ order: o, decision: 'approved' }))}>✓ Approve 1st batch</button>
              <button className="edit-only bad" onClick={go(() => setFbModal({ order: o, decision: 'not_ok' }))}>✕ 1st batch not OK</button>
            </>)}
            <button className="edit-only" onClick={go(() => setFirstNeeded(o, !o.needs_first_batch))}>
              {o.needs_first_batch ? '☑' : '☐'} Needs 1st batch approval
            </button>
            <hr />
            {o.status === 'hold'
              ? <button className="edit-only ok" onClick={go(() => releaseOne(o))}>✅ Release hold</button>
              : o.status !== 'done' && <button className="edit-only bad" onClick={go(() => holdOne(o))}>⏸ Put on hold…</button>}
            {o.status !== 'done' && <button className="edit-only bad" onClick={go(() => setCancelFor(o))}>✕ Cancel order…</button>}
            </>)}
          </div>
        )
      })()}

      {/* ── New / Edit modal ── */}
      {(modal === 'new' || modal === 'edit') && (
        <div className="modal-overlay" onClick={() => setModal(null)}>
          <div className="modal" style={{ maxWidth: 680 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">{modal === 'new' ? '+ New Order' : 'Edit Order'}</span>
              <button className="small" onClick={() => setModal(null)}>✕</button>
            </div>
            <div className="form-grid" style={{ marginBottom: 14 }}>
              {([
                ['party',          'Party Name'],
                ['sub_party',      'Sub Party'],
                ['sales_person',   'Sales Person'],
                ['article',        'Article'],
                ['blend',          'Blend'],
                ['width',          'Width'],
                ['gsm',            'GSM'],
                ['color',          'Color'],
                ['lab_no',         'Lab No.'],
                ['lot_no',         'LOT No.'],
                ['challan_no',     'Challan No.'],
                ['qty_kg',         'Qty (Kg)'],
                ['qty_mtr',        'Qty (Mtr)'],
                ['no_of_taka',     'No. of Taka'],
                ['type_of_finish', 'Type of Finish'],
                ['type_of_packing','Type of Packing'],
              ] as [string, string][]).map(([key, label]) => (
                <div key={key} className="form-group">
                  <label>{label}</label>
                  {key === 'party' ? (
                    <>
                      <input list="party-opts" value={formData[key] || ''} placeholder={label}
                        onChange={e => setFormData((p: any) => ({ ...p, [key]: e.target.value }))} />
                      <datalist id="party-opts">
                        {customers.map((c: any) => <option key={c.id} value={c.name} />)}
                      </datalist>
                    </>
                  ) : (
                    <input
                      type={['qty_kg','qty_mtr','no_of_taka'].includes(key) ? 'number' : 'text'}
                      value={formData[key] || ''} placeholder={label}
                      onChange={e => setFormData((p: any) => ({ ...p, [key]: e.target.value }))} />
                  )}
                </div>
              ))}

              <div className="form-group">
                <label>Hold/Approval</label>
                <select value={formData.hold_approval || ''}
                  onChange={e => setFormData((p: any) => ({ ...p, hold_approval: e.target.value }))}>
                  <option value="">None</option>
                  <option value="Hold">Hold</option>
                  {formData.hold_approval === '1st Batch Approval' && <option value="1st Batch Approval">1st Batch Approval</option>}
                </select>
              </div>

              <div className="form-group">
                <label>1st Batch Approval</label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 400, fontSize: 13, padding: '7px 0', textTransform: 'none', letterSpacing: 0 }}>
                  <input type="checkbox" checked={!!formData.needs_first_batch || formData.hold_approval === '1st Batch Approval'}
                    onChange={e => setFormData((p: any) => ({ ...p, needs_first_batch: e.target.checked,
                      ...(p.hold_approval === '1st Batch Approval' ? { hold_approval: '' } : {}) }))} />
                  Split only the 1st batch until it is approved
                </label>
              </div>

              {formData.hold_approval === 'Hold' && (
                <div className="form-group">
                  <label>Hold Remark *</label>
                  <input value={formData.hold_reason || ''} placeholder="Reason for hold"
                    onChange={e => setFormData((p: any) => ({ ...p, hold_reason: e.target.value }))} />
                </div>
              )}

              <div className="form-group">
                <label>Order Number</label>
                <input value={formData.order_number || ''} readOnly placeholder="Assigned automatically on save"
                  style={{ background: 'var(--bg-secondary)', fontWeight: 700, color: 'var(--accent)' }} />
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 16 }}>
              <label>Remarks</label>
              <textarea value={formData.remarks || ''} rows={2}
                onChange={e => setFormData((p: any) => ({ ...p, remarks: e.target.value }))} />
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button className="primary" onClick={saveOrder} disabled={saving}>
                {saving ? 'Saving…' : '✓ Save Order'}
              </button>
              <button onClick={() => setModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ── View modal ── */}
      {modal === 'view' && selectedOrder && (
        <div className="modal-overlay" onClick={() => setModal(null)}>
          <div className="modal" style={{ maxWidth: 760 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Order — {selectedOrder.order_number}</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="small primary edit-only" onClick={() => openEditModal(selectedOrder)}>Edit</button>
                {!selectedOrder.supervisor_id && (
                  <button className="small primary edit-only" onClick={() => openAssignModal(selectedOrder)}>{selectedOrder.supervisor_id ? 'Re-assign' : 'Assign'}</button>
                )}
                <button className="small" onClick={() => setModal(null)}>✕</button>
              </div>
            </div>
            <div className="form-grid" style={{ marginBottom: 14 }}>
              {([
                ['Order #',     selectedOrder.order_number],
                ['Status',      <StatusBadge key="s" status={selectedOrder.status} />],
                ['Party',       selectedOrder.party],
                ['Sub Party',   selectedOrder.sub_party],
                ['Article',     selectedOrder.article],
                ['Color',       selectedOrder.color],
                ['Blend',       selectedOrder.blend],
                ['Qty (Kg)',    selectedOrder.qty_kg],
                ['Qty (Mtr)',   selectedOrder.qty_mtr],
                ['No. of Taka', selectedOrder.no_of_taka],
                ['Lab No.',     selectedOrder.lab_no],
                ['Lot No.',     selectedOrder.lot_no],
                ['Challan No.', selectedOrder.challan_no],
                ['Remarks',     selectedOrder.remarks],
                ['Supervisor',  supervisors.find(s => s.id === selectedOrder.supervisor_id)?.name || '-'],
                ['Machine',     machines.find(m => m.id === selectedOrder.machine_id)?.name || '-'],
                ['Hold',        selectedOrder.hold_approval || '-'],
                ['Hold Reason', selectedOrder.hold_reason   || '-'],
                ...(selectedOrder.status === 'hold' ? [
                  ['Hold since', selectedOrder.hold_since ? new Date(selectedOrder.hold_since).toLocaleDateString('en-GB') : '-'],
                  ['Unhold on', selectedOrder.hold_until ? selectedOrder.hold_until.split('-').reverse().join('/') : '-'],
                  ['Hold note', selectedOrder.hold_note || '-'],
                ] : []),
                ...(selectedOrder.cancelled_at ? [
                  ['Cancelled', `${Number(selectedOrder.cancelled_kg || 0)} kg on ${new Date(selectedOrder.cancelled_at).toLocaleDateString('en-GB')} by ${selectedOrder.cancelled_by || '-'}`],
                  ['Cancel reason', [selectedOrder.cancel_reason, selectedOrder.cancel_note].filter(Boolean).join(' — ') || '-'],
                ] : []),
                ...(selectedOrder.needs_first_batch ? [
                  ['1st batch', selectedOrder.first_batch_state === 'approved' ? `Approved ${selectedOrder.first_batch_at ? new Date(selectedOrder.first_batch_at).toLocaleDateString('en-GB') : ''} by ${selectedOrder.first_batch_by || '-'}`
                    : selectedOrder.first_batch_state === 'not_ok' ? `Not OK — ${selectedOrder.first_batch_note || ''}` : (batchCount[selectedOrder.id] ? 'Waiting for approval' : 'Not split yet')],
                ] : []),
                ['Delivery date', deliveryOf(selectedOrder) ? new Date(deliveryOf(selectedOrder) as string).toLocaleDateString('en-GB') : '-'],
                ['High priority', selectedOrder.high_priority ? '⚑ Yes' : '-'],
              ] as [string, any][]).map(([label, value]) => (
                <div key={label}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)',
                    textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 2 }}>{label}</div>
                  <div style={{ fontSize: 13 }}>{value || '-'}</div>
                </div>
              ))}
            </div>
            <LabRecipeBox labNo={selectedOrder.lab_no} />
            <OrderChangesBox orderNumber={selectedOrder.order_number} />
            {(selectedOrder.process_route || []).length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)',
                  textTransform: 'uppercase', marginBottom: 8 }}>Process Route</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                  {(selectedOrder.process_route as string[]).map((code, i, arr) => {
                    const proc = processList.find((p: any) => p.code === code)
                    return (
                      <React.Fragment key={i}>
                        <span className="process-step">{proc?.name || code}</span>
                        {i < arr.length - 1 && <span style={{ color: 'var(--text-tertiary)', fontSize: 12 }}>→</span>}
                      </React.Fragment>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Assign modal ── */}
      {modal === 'assign' && selectedOrder && (
        <AssignModal
          order={selectedOrder}
          supervisors={supervisors}
          onAssign={doAssign}
          onClose={() => setModal(null)}
          saving={saving}
        />
      )}

      {/* ── Auto Split (machine loading) ── */}
      {autoSplitOrder && (
        <AutoSplitModal order={autoSplitOrder} firstOnly={!!autoSplitOrder._firstOnly} onClose={() => setAutoSplitOrder(null)}
          onSaved={msg => { setAutoSplitOrder(null); showToast(msg); loadAll() }} />
      )}

      {/* ── ⏸ Hold popup ── */}
      {holdIds && (
        <HoldModal orders={orders.filter(o => holdIds.includes(o.id))} supervisors={supervisors}
          saving={saving} onClose={() => setHoldIds(null)} onSave={(r, n, u) => saveHold(holdIds, r, n, u)} />
      )}

      {/* ── 👤 Re-assign a split order ── */}
      {reassignFor && (
        <ReassignModal order={reassignFor} supervisors={supervisors} machines={machines} processList={processList}
          saving={saving} onClose={() => setReassignFor(null)} onSave={body => saveReassign(reassignFor, body)} />
      )}

      {/* ── ✕ Cancel order ── */}
      {cancelFor && (
        <CancelModal order={cancelFor} saving={saving} onClose={() => setCancelFor(null)}
          onSave={(r, n) => saveCancel(cancelFor, r, n)} />
      )}

      {/* ── ✓ / ✕ 1st batch ── */}
      {fbModal && (
        <FirstBatchModal order={fbModal.order} decision={fbModal.decision} saving={saving}
          splitKg={allocations[fbModal.order.id] || 0} firstAt={firstSplitAt[fbModal.order.id]} at={atText(fbModal.order)}
          onClose={() => setFbModal(null)} onSave={(r, n) => saveFirstDecision(fbModal.order, fbModal.decision, r, n)} />
      )}

      {/* ── Split modal ── */}
      {modal === 'split' && selectedOrder && (
        <SplitModal
          order={selectedOrder}
          splitParts={splitParts}
          setSplitParts={setSplitParts}
          onSave={saveSplits}
          onClose={() => setModal(null)}
          saving={saving}
        />
      )}

      {/* ── Bulk modal ── */}
      {showBulkModal && (
        <div className="modal-overlay" onClick={closeBulk}>
          <div className="modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">
                {bulkAction === 'assign' && '👤 Assign Supervisor'}
                {bulkAction === 'hold'   && '⏸ Put on Hold'}
                {bulkAction === 'delete' && '🗑 Delete Orders'}
              </span>
              <button className="small" onClick={closeBulk}>✕</button>
            </div>

            <div style={{ background: 'var(--bg-secondary)', borderRadius: 8,
              padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>
              <span style={{ fontWeight: 700, color: bulkAction === 'delete' ? 'var(--danger)' : 'var(--accent)' }}>
                {selectedIds.size} order{selectedIds.size !== 1 ? 's' : ''}
              </span>
              <span style={{ color: 'var(--text-secondary)' }}>
                {bulkAction === 'delete' ? ' will be permanently deleted' : ' will be updated'}
              </span>
            </div>

            {bulkAction === 'assign' && (
              <div className="form-group" style={{ marginBottom: 14 }}>
                <label>Supervisor *</label>
                <select value={bulkSupervisor} onChange={e => setBulkSupervisor(e.target.value)}>
                  <option value="">— Choose —</option>
                  {supervisors.map((s: any) => <option key={s.id} value={s.name}>{s.name}</option>)}
                </select>
              </div>
            )}

            {bulkAction === 'hold' && (
              <div className="form-group" style={{ marginBottom: 14 }}>
                <label>Hold Reason (optional)</label>
                <textarea value={bulkHoldReason} rows={3}
                  placeholder="Reason for hold…"
                  onChange={e => setBulkHoldReason(e.target.value)} />
              </div>
            )}

            {bulkAction === 'delete' && (
              <div style={{ background: 'var(--danger-light)', border: '1px solid var(--danger)',
                borderRadius: 8, padding: '12px 14px', marginBottom: 14,
                fontSize: 12, color: 'var(--danger)' }}>
                ⚠ This cannot be undone. Only an order whose batches haven't started can be deleted — its waiting batches and planned dates go with it. Others are refused and listed.
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={closeBulk}>Cancel</button>
              <button
                className={bulkAction === 'delete' ? '' : 'primary'}
                style={bulkAction === 'delete' ? {
                  background: 'var(--danger)', color: '#fff', border: 'none',
                  padding: '8px 14px', borderRadius: 6, fontWeight: 700, cursor: 'pointer', fontSize: 13,
                } : {}}
                disabled={saving
                  || (bulkAction === 'assign' && !bulkSupervisor)}
                onClick={() => applyBulk()}>
                {saving ? 'Working…'
                  : bulkAction === 'delete' ? `🗑 Delete ${selectedIds.size}`
                  : `Apply to ${selectedIds.size}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────────

function AssignModal({ order, supervisors, onAssign, onClose, saving }: {
  order: any; supervisors: any[]; onAssign: (name: string) => void; onClose: () => void; saving: boolean
}) {
  const [chosen, setChosen] = useState(
    supervisors.find(s => s.id === order.supervisor_id)?.name || ''
  )

  // Recommended supervisor for this article — fetched once, since it doesn't
  // depend on what's currently selected in the dropdown.
  const [recSup, setRecSup] = useState<any>(null)
  useEffect(() => {
    if (!order.article) return
    let cancelled = false
    const colourQ = order.color ? `&colour=${encodeURIComponent(order.color)}` : ''
    fetch(`/api/predict?type=supervisor&article=${encodeURIComponent(order.article)}${colourQ}`, { cache: 'no-store' })
      .then(r => r.json()).then(d => { if (!cancelled) setRecSup(d) }).catch(() => {})
    return () => { cancelled = true }
  }, [order.article, order.color])

  // Faulty/FOB risk — re-fetched every time `chosen` changes, so switching
  // the dropdown shows risk for that SPECIFIC supervisor, not just the
  // recommended one. This is the actual decision-support moment: comparing
  // options before committing, not just seeing one static suggestion.
  const [risk, setRisk] = useState<{ faulty: any; fob: any } | null>(null)
  const [riskLoading, setRiskLoading] = useState(false)
  useEffect(() => {
    if (!order.article) return
    let cancelled = false
    setRiskLoading(true)
    const colourQ = order.color ? `&colour=${encodeURIComponent(order.color)}` : ''
    const supQ = chosen ? `&supervisor=${encodeURIComponent(chosen)}` : ''
    Promise.all([
      fetch(`/api/predict?type=faulty_risk&article=${encodeURIComponent(order.article)}${colourQ}${supQ}`, { cache: 'no-store' }).then(r => r.json()),
      fetch(`/api/predict?type=fob_risk&article=${encodeURIComponent(order.article)}${colourQ}${supQ}`, { cache: 'no-store' }).then(r => r.json()),
    ]).then(([faulty, fob]) => { if (!cancelled) { setRisk({ faulty, fob }); setRiskLoading(false) } })
      .catch(() => { if (!cancelled) setRiskLoading(false) })
    return () => { cancelled = true }
  }, [order.article, order.color, chosen])

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Assign Supervisor — {order.order_number}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8,
          padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>
          <strong>{order.article}</strong> · {order.color} · {order.qty_kg} Kg
        </div>

        {recSup?.recommendedSupervisor && (
          <div style={{ background: 'var(--accent-light)', border: '1px solid var(--accent)',
            borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 12 }}>
            💡 Historically assigned to <strong>{recSup.recommendedSupervisor}</strong> in {recSup.sampleSize} similar order(s)
            {recSup.confidence !== 'learned' && <span style={{ color: 'var(--text-tertiary)' }}> ({recSup.confidence === 'shrunk' ? 'thin sample' : 'no strong history yet'})</span>}
            {recSup.alternatives?.length > 1 && (
              <div style={{ color: 'var(--text-tertiary)', marginTop: 2 }}>
                Also seen: {recSup.alternatives.slice(1).map((a: any) => `${a.value} (${a.count}x)`).join(', ')}
              </div>
            )}
          </div>
        )}

        {risk && (risk.faulty?.sampleSize > 0 || risk.fob?.sampleSize > 0) && (
          <div style={{ background: 'var(--warning-light)', border: '1px solid var(--warning)',
            borderRadius: 8, padding: '8px 12px', marginBottom: 14, fontSize: 12, opacity: riskLoading ? 0.6 : 1 }}>
            <div>
              ⚠️ Faulty risk{chosen ? ` under ${chosen}` : ''}: <strong>{(risk.faulty.riskRate * 100).toFixed(0)}%</strong> ({risk.faulty.sampleSize} samples, {risk.faulty.confidence})
              {risk.faulty.topReasons?.length > 0 && (
                <span style={{ color: 'var(--text-tertiary)' }}> — most common: {risk.faulty.topReasons[0].value} ({risk.faulty.topReasons[0].count}x)</span>
              )}
            </div>
            {risk.fob?.sampleSize > 0 && (
              <div style={{ marginTop: 2 }}>
                FOB risk{chosen ? ` under ${chosen}` : ''}: <strong>{(risk.fob.riskRate * 100).toFixed(0)}%</strong> ({risk.fob.sampleSize} samples, {risk.fob.confidence})
              </div>
            )}
          </div>
        )}

        <div className="form-group" style={{ marginBottom: 16 }}>
          <label>Select Supervisor</label>
          <select value={chosen} onChange={e => setChosen(e.target.value)}>
            <option value="">— Select —</option>
            {supervisors.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="primary" onClick={() => onAssign(chosen)} disabled={saving || !chosen}>
            {saving ? 'Assigning…' : '✓ Assign'}
          </button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

function SplitModal({ order, splitParts, setSplitParts, onSave, onClose, saving }: {
  order: any; splitParts: any[]; setSplitParts: React.Dispatch<React.SetStateAction<any[]>>;
  onSave: () => void; onClose: () => void; saving: boolean
}) {
  const totalKg   = splitParts.reduce((s, p) => s + (parseFloat(p.kg) || 0), 0)
  const alreadySplitKg = parseFloat(order._allocatedKg) || 0
  const remaining = (parseFloat(order.qty_kg) || 0) - alreadySplitKg - totalKg
  const ok        = Math.abs(remaining) < 0.5

  // Build available machines per process from process_machines
  // process_machines: { processCode: [machineId1, machineId2] }
  const processMachines: Record<string, string[]> = order.process_machines || {}
  const allMachines: any[] = order._machines || []

  // Get machine names for a process
  const getMachineOptions = (processCode: string): {id:string;name:string}[] => {
    const ids = processMachines[processCode] || []
    return ids.map((id: string) => {
      const m = allMachines.find((m:any) => m.id === id)
      return m ? { id: m.id, name: m.name } : null
    }).filter((x: { id: string; name: string } | null): x is { id: string; name: string } => !!x)
  }

  // Get all unique machine options across all processes (for batch machine picker)
  const allMachineOptions = (() => {
    const seen = new Set<string>()
    const opts: {id:string;name:string}[] = []
    for (const ids of Object.values(processMachines)) {
      for (const id of (ids as string[])) {
        if (!seen.has(id)) {
          const m = allMachines.find((m:any) => m.id === id)
          if (m) { seen.add(id); opts.push({ id: m.id, name: m.name }) }
        }
      }
    }
    // If no process_machines, use order.machine_id as only option
    if (!opts.length && order.machine_id) {
      const m = allMachines.find((m:any) => m.id === order.machine_id)
      if (m) opts.push({ id: m.id, name: m.name })
    }
    return opts
  })()

  // Processes that have TWO machines on this order → ask which one per batch.
  // Processes with one machine are filled in automatically.
  const routeOrder: string[] = order.process_route || []
  const choiceProcs: string[] = Object.entries(processMachines)
    .filter(([, ids]) => (ids as string[]).filter(Boolean).length > 1)
    .map(([code]) => code)
    .sort((a, b) => routeOrder.indexOf(a) - routeOrder.indexOf(b))
  const hasDualMachines = choiceProcs.length > 0
  const updPm = (i: number, code: string, val: string) =>
    setSplitParts(p => p.map((b, j) => j === i ? { ...b, pm: { ...(b.pm || {}), [code]: val } } : b))

  // Recommended machine (historical-only, see file header caveat) + article-
  // level faulty/FOB risk — fetched once on mount, not re-fetched per machine
  // selection (machine-name matching between live and historical data isn't
  // reliable enough yet to make per-selection risk meaningful here).
  const [recMachine, setRecMachine] = useState<any>(null)
  const [risk, setRisk] = useState<{ faulty: any; fob: any } | null>(null)
  useEffect(() => {
    if (!order.article) return
    let cancelled = false
    const colourQ = order.color ? `&colour=${encodeURIComponent(order.color)}` : ''
    fetch(`/api/predict?type=machine&article=${encodeURIComponent(order.article)}${colourQ}`, { cache: 'no-store' })
      .then(r => r.json()).then(d => { if (!cancelled) setRecMachine(d) }).catch(() => {})
    Promise.all([
      fetch(`/api/predict?type=faulty_risk&article=${encodeURIComponent(order.article)}${colourQ}`, { cache: 'no-store' }).then(r => r.json()),
      fetch(`/api/predict?type=fob_risk&article=${encodeURIComponent(order.article)}${colourQ}`, { cache: 'no-store' }).then(r => r.json()),
    ]).then(([faulty, fob]) => { if (!cancelled) setRisk({ faulty, fob }) }).catch(() => {})
    return () => { cancelled = true }
  }, [order.article, order.color])

  const firstOnly = !!order._firstOnly
  const add    = () => { if (!firstOnly) setSplitParts(p => [...p, { kg: 0, mtr: 0, taka: 0, machine_id: allMachineOptions[0]?.id || '', sub_prod_no: '' }]) }
  const remove = (i: number) => setSplitParts(p => p.filter((_, j) => j !== i))
  const upd    = (i: number, field: string, val: string) =>
    setSplitParts(p => p.map((b, j) => j === i ? { ...b, [field]: val } : b))
  const balance = () => {
    const total = splitParts.reduce((s, p) => s + (parseFloat(p.kg) || 0), 0) || (order.qty_kg || 0)
    const per = total / splitParts.length
    setSplitParts(splitParts.map(p => ({ ...p, kg: per })))
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 700 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Split Order — {order.order_number}{firstOnly && <span style={{ color: '#b45309' }}> · 1st Batch Approval</span>}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ background: 'var(--bg-secondary)', padding: '8px 14px', borderRadius: 8,
          marginBottom: 10, fontSize: 13, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <span><strong>Order Total:</strong> {order.qty_kg} Kg</span>
          {alreadySplitKg > 0 && (
            <span><strong>Already split:</strong> {alreadySplitKg.toFixed(1)} Kg ({order._existingBatchCount} batch{order._existingBatchCount === 1 ? '' : 'es'} — kept as they are)</span>
          )}
          <span><strong>Article:</strong> {order.article}</span>
          <span><strong>Color:</strong> {order.color}</span>
          {hasDualMachines && (
            <span style={{ color: 'var(--accent)', fontWeight: 600 }}>
              Pick the machine for {choiceProcs.join(', ')} per batch ↓
            </span>
          )}
        </div>
        {firstOnly ? (
          <div style={{ background: '#FFF8EC', border: '1px solid #F5C98A', color: '#7c4a03',
            borderRadius: 8, padding: '8px 14px', marginBottom: 10, fontSize: 13 }}>
            This order needs the <b>1st batch approved</b> first. Split <b>one batch</b> now (type its kg) —{' '}
            {remaining > 0.05
              ? <>the other <b>{remaining.toFixed(1)} kg</b> stays locked until <b>✓ Approve 1st batch</b> on the Orders page.</>
              : <>right now this batch is the <b>whole order</b>, so nothing would wait for the approval.</>}
          </div>
        ) : (
        <div style={{ background: ok ? 'var(--success-light)' : 'var(--danger-light)',
          color: ok ? 'var(--success)' : 'var(--danger)',
          borderRadius: 8, padding: '7px 14px', marginBottom: 10, fontSize: 13, fontWeight: 500 }}>
          This split: {totalKg.toFixed(1)} Kg · Remaining after save: {remaining.toFixed(1)} Kg {ok ? '✓' : '⚠ (partial split)'}
        </div>
        )}

        {recMachine?.recommendedMachine && (
          <div style={{ background: 'var(--accent-light)', border: '1px solid var(--accent)',
            borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 12 }}>
            💡 Historically this article most often used machine <strong>{recMachine.recommendedMachine}</strong> ({recMachine.sampleSize} historical samples, {recMachine.confidence})
            <div style={{ color: 'var(--text-tertiary)', marginTop: 2 }}>
              Uses historical short-code naming — may not exactly match a live machine name above.
            </div>
          </div>
        )}

        {risk && (risk.faulty?.sampleSize > 0 || risk.fob?.sampleSize > 0) && (
          <div style={{ background: 'var(--warning-light)', border: '1px solid var(--warning)',
            borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 12 }}>
            <div>
              ⚠️ Faulty risk for this article: <strong>{(risk.faulty.riskRate * 100).toFixed(0)}%</strong> ({risk.faulty.sampleSize} samples, {risk.faulty.confidence})
              {risk.faulty.topReasons?.length > 0 && (
                <span style={{ color: 'var(--text-tertiary)' }}> — most common: {risk.faulty.topReasons[0].value} ({risk.faulty.topReasons[0].count}x)</span>
              )}
            </div>
            {risk.fob?.sampleSize > 0 && (
              <div style={{ marginTop: 2 }}>
                FOB risk: <strong>{(risk.fob.riskRate * 100).toFixed(0)}%</strong> ({risk.fob.sampleSize} samples, {risk.fob.confidence})
              </div>
            )}
          </div>
        )}

        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 10 }}>
          <thead>
            <tr style={{ background: 'var(--bg-secondary)' }}>
              <th style={{ padding: '6px 8px', fontSize: 11, textAlign: 'left', borderBottom: '1px solid var(--border-light)' }}>Batch</th>
              <th style={{ padding: '6px 8px', fontSize: 11, textAlign: 'left', borderBottom: '1px solid var(--border-light)' }}>Qty (Kg)</th>
              <th style={{ padding: '6px 8px', fontSize: 11, textAlign: 'left', borderBottom: '1px solid var(--border-light)' }}>Qty (Mtr)</th>
              <th style={{ padding: '6px 8px', fontSize: 11, textAlign: 'left', borderBottom: '1px solid var(--border-light)' }}>Taka</th>
              <th style={{ padding: '6px 8px', fontSize: 11, textAlign: 'left', borderBottom: '1px solid var(--border-light)' }}>Sub Prod No.</th>
              {choiceProcs.map(code => (
                <th key={code} style={{ padding: '6px 8px', fontSize: 11, textAlign: 'left', borderBottom: '1px solid var(--border-light)' }}>
                  {code} machine
                </th>
              ))}
              <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-light)' }}></th>
            </tr>
          </thead>
          <tbody>
            {splitParts.map((part, i) => (
              <tr key={i} style={{ borderBottom: '1px solid var(--border-light)' }}>
                <td style={{ padding: '6px 8px', fontSize: 12, fontWeight: 600 }}>{firstOnly ? '1st batch' : `New #${i + 1}`}</td>
                {(['kg', 'mtr', 'taka'] as const).map(f => (
                  <td key={f} style={{ padding: '6px 8px' }}>
                    <input type="number" value={part[f]}
                      onChange={e => upd(i, f, e.target.value)}
                      style={{ width: 80, padding: '4px 6px', fontSize: 12,
                        border: '1px solid var(--border-medium)', borderRadius: 4,
                        background: 'var(--bg-primary)', color: 'var(--text-primary)' }} />
                  </td>
                ))}
                <td style={{ padding: '6px 8px' }}>
                  <input type="text" value={part.sub_prod_no || ''} maxLength={30} placeholder="e.g. P-5201-A"
                    onChange={e => upd(i, 'sub_prod_no', e.target.value.toUpperCase())}
                    style={{ width: 110, padding: '4px 6px', fontSize: 12,
                      border: '1px solid var(--border-medium)', borderRadius: 4,
                      background: 'var(--bg-primary)', color: 'var(--text-primary)' }} />
                </td>
                {choiceProcs.map(code => {
                  const opts = getMachineOptions(code)
                  return (
                    <td key={code} style={{ padding: '6px 8px' }}>
                      <select
                        value={part.pm?.[code] || opts[0]?.id || ''}
                        onChange={e => updPm(i, code, e.target.value)}
                        style={{ padding: '4px 8px', fontSize: 12, border: '1px solid var(--border-medium)',
                          borderRadius: 4, background: 'var(--bg-primary)', color: 'var(--text-primary)',
                          fontWeight: 600, minWidth: 130 }}>
                        {opts.map(m => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                    </td>
                  )
                })}
                <td style={{ padding: '6px 8px' }}>
                  {splitParts.length > 1 && (
                    <button className="xs danger" onClick={() => remove(i)}>✕</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {firstOnly && remaining > 0.05 && (
          <div style={{ fontSize: 12, color: '#9a5b00', fontWeight: 600, margin: '-4px 0 10px 8px' }}>
            🔒 {remaining.toFixed(1)} kg — split after approval
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <button className="small" onClick={add} disabled={firstOnly}>➕ Add Batch</button>
          <button className="small" onClick={balance} disabled={firstOnly}>Auto-Balance</button>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="primary" onClick={onSave} disabled={saving}>
            {saving ? 'Saving…' : firstOnly ? '✓ Split 1st batch' : '✓ Save Splits'}
          </button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

// ⏸ Put on hold: why (required), note, unhold-on date — one order or the ticked ones
function HoldModal({ orders, supervisors, saving, onClose, onSave }: {
  orders: any[]; supervisors: any[]; saving: boolean; onClose: () => void
  onSave: (reason: string, note: string, until: string) => void
}) {
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')
  const [note, setNote] = useState('')
  const [until, setUntil] = useState('')
  const reason = pick === 'Other' ? other.trim() : pick
  const one = orders.length === 1 ? orders[0] : null
  const supNames = [...new Set(orders.map(o => supervisors.find(s => s.id === o.supervisor_id)?.name).filter(Boolean))] as string[]
  const units = [...new Set(orders.map(o => o.party).filter(Boolean))] as string[]
  const today = new Date(); today.setMinutes(today.getMinutes() - today.getTimezoneOffset())
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 620 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">⏸ Put on Hold — {one ? one.order_number : `${orders.length} orders`}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '9px 14px', marginBottom: 12, fontSize: 13 }}>
          {one ? [one.sub_party || one.party, one.article, one.color, `${one.qty_kg} kg`, supNames[0]].filter(Boolean).join(' · ')
            : orders.map(o => o.order_number).join(', ')}
        </div>
        <div className="form-group" style={{ marginBottom: 12 }}>
          <label>Why? * (pick one)</label>
          <div className="ord-pills">
            {[...HOLD_REASONS, 'Other'].map(r => (
              <button key={r} type="button" className={'ord-pill' + (pick === r ? ' on' : '')} onClick={() => setPick(r)}>
                {r === 'Other' ? 'Other…' : r}
              </button>
            ))}
          </div>
          {pick === 'Other' && (
            <input autoFocus value={other} maxLength={200} placeholder="Write the reason" style={{ marginTop: 8 }}
              onChange={e => setOther(e.target.value)} />
          )}
        </div>
        <div className="form-group" style={{ marginBottom: 12 }}>
          <label>Note (optional)</label>
          <input value={note} maxLength={500} placeholder="e.g. Lab number not approved by party yet" onChange={e => setNote(e.target.value)} />
        </div>
        <div style={{ display: 'flex', gap: 14, marginBottom: 10, flexWrap: 'wrap' }}>
          <div className="form-group" style={{ flex: '1 1 220px' }}>
            <label>Unhold on (optional) — bell reminder that day</label>
            <input type="date" value={until} min={today.toISOString().slice(0, 10)} onChange={e => setUntil(e.target.value)} style={{ maxWidth: 190 }} />
          </div>
          <div style={{ flex: '1 1 220px', fontSize: 12.5, lineHeight: 1.8 }}>
            <b style={{ fontSize: 11, color: 'var(--text-secondary)', letterSpacing: '0.04em' }}>WHO IS TOLD (bell)</b><br />
            ☑ {units.length ? `Unit ${units.join(', ')}` : 'The unit'} — Order Sheet row goes red<br />
            ☑ {supNames.length ? `Supervisor ${supNames.join(', ')}` : 'The supervisor'}
          </div>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
          Running batches are not stopped; batches not started wait. Release hold works as now. Saved in Order Changes.
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}>Cancel</button>
          <button disabled={saving || !reason} onClick={() => onSave(reason, note.trim(), until)}
            style={{ background: 'var(--danger)', color: '#fff', border: 'none', padding: '8px 14px', borderRadius: 6, fontWeight: 700, cursor: 'pointer', opacity: saving || !reason ? 0.5 : 1 }}>
            {saving ? 'Saving…' : `⏸ Put on hold${orders.length > 1 ? ` (${orders.length})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}

// ✓ Approve 1st batch / ✕ 1st batch not OK
function FirstBatchModal({ order, decision, saving, splitKg, firstAt, at, onClose, onSave }: {
  order: any; decision: 'approved' | 'not_ok'; saving: boolean; splitKg: number; firstAt?: string; at: string
  onClose: () => void; onSave: (reason: string, note: string) => void
}) {
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')
  const [note, setNote] = useState('')
  const reason = pick === 'Other' ? other.trim() : pick
  const left = Math.max(0, Math.round(((parseFloat(order.qty_kg) || 0) - splitKg) * 10) / 10)
  const ok = decision === 'approved'
  const days = firstAt ? Math.max(0, Math.round((Date.now() - Date.parse(firstAt)) / 86400000)) : null
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">{ok ? '✓ Approve 1st batch' : '✕ 1st batch not OK'} — {order.order_number}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '9px 14px', fontSize: 13, marginBottom: 12, lineHeight: 1.6 }}>
          1st batch <b>{Math.round(splitKg * 10) / 10} kg</b>{at ? ` · at ${at}` : ''}{firstAt ? ` · split ${new Date(firstAt).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })}${days !== null ? ` (${days} d)` : ''}` : ''}<br />
          Left to split: <b>{left} kg</b>
          {order.first_batch_state === 'not_ok' && order.first_batch_note && <><br /><span style={{ color: '#B91C1C' }}>Last time not OK: {order.first_batch_note}</span></>}
        </div>
        {!ok && (
          <div className="form-group" style={{ marginBottom: 10 }}>
            <label>Why? *</label>
            <div className="ord-pills">
              {[...NOT_OK_REASONS, 'Other'].map(r => (
                <button key={r} type="button" className={'ord-pill' + (pick === r ? ' on' : '')} onClick={() => setPick(r)}>{r === 'Other' ? 'Other…' : r}</button>
              ))}
            </div>
            {pick === 'Other' && <input autoFocus value={other} maxLength={200} placeholder="Write the reason" style={{ marginTop: 8 }} onChange={e => setOther(e.target.value)} />}
          </div>
        )}
        <div className="form-group" style={{ marginBottom: 12 }}>
          <label>Note (optional)</label>
          <input value={note} maxLength={500} placeholder={ok ? 'e.g. Party OK on shade by WhatsApp' : 'e.g. Need brighter — redo'} onChange={e => setNote(e.target.value)} />
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
          {ok ? 'Saved in Order Changes (who / when). Split, Auto Split and Full Split work normally after this; the unit sees it on its bell and in the change list.'
              : `The rest (${left} kg) stays locked. Repair / reprocess the batch the usual way, then press ✓ Approve 1st batch.`}
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}>Cancel</button>
          {ok
            ? <button className="success" style={{ fontWeight: 700 }} disabled={saving} onClick={() => onSave('', note.trim())}>{saving ? 'Saving…' : `✓ Approve — unlock ${left} kg`}</button>
            : <button className="danger" style={{ fontWeight: 700 }} disabled={saving || !reason} onClick={() => onSave(reason, note.trim())}>{saving ? 'Saving…' : '✕ Save Not OK'}</button>}
        </div>
      </div>
    </div>
  )
}

// ✕ Cancel order: shows what goes on (started batches) and what is cancelled (waiting batches + not split yet)
function CancelModal({ order, saving, onClose, onSave }: {
  order: any; saving: boolean; onClose: () => void; onSave: (reason: string, note: string) => void
}) {
  const [batches, setBatches] = useState<any[] | null>(null)
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    let off = false
    fetch(`/api/batches?order_id=${order.id}`, { cache: 'no-store' }).then(r => r.json())
      .then(d => { if (!off) setBatches((d.data || []).filter((b: any) => b.status !== 'reprocessed')) })
      .catch(() => { if (!off) setBatches([]) })
    return () => { off = true }
  }, [order.id])
  const reason = pick === 'Other' ? other.trim() : pick
  const r1 = (x: number) => Math.round(x * 10) / 10
  const qty = parseFloat(order.qty_kg) || 0
  const list = batches || []
  const running = list.filter(b => !waitingBatch(b)), waiting = list.filter(waitingBatch)
  const keepKg = running.reduce((t, b) => t + (parseFloat(b.kg) || 0), 0)
  const splitKg = list.reduce((t, b) => t + (parseFloat(b.kg) || 0), 0)
  const unsplit = Math.max(0, qty - splitKg)
  const cancelKg = Math.max(0, qty - keepKg)
  const nothing = batches !== null && cancelKg < 0.5
  const td: React.CSSProperties = { padding: '6px 8px', fontSize: 12.5, borderBottom: '1px solid var(--border-light)', whiteSpace: 'normal' }
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 600 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">✕ Cancel {order.order_number}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '9px 14px', marginBottom: 12, fontSize: 13 }}>
          {[order.sub_party || order.party, order.article, order.color, `${order.qty_kg} kg`, list.length ? `${list.length} batch${list.length > 1 ? 'es' : ''}` : 'not split'].filter(Boolean).join(' · ')}
        </div>
        {batches === null ? <div style={{ padding: 12, fontSize: 13, color: 'var(--text-tertiary)' }}>Loading batches…</div> : (
          <table style={{ width: '100%', minWidth: 0, borderCollapse: 'collapse', marginBottom: 12, tableLayout: 'fixed' }}>
            <colgroup><col /><col style={{ width: 90 }} /></colgroup>
            <tbody>
              {running.map(b => (
                <tr key={b.id}><td style={td}>{b.batch_id || 'Batch'} · {b.kg} kg · <span className="ord-chip ok">{b.status === 'done' || b.is_done ? 'done' : `running${b.current_process ? ' at ' + b.current_process : ''}`}</span> — stays, finishes as planned</td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{r1(parseFloat(b.kg) || 0)} kg</td></tr>
              ))}
              {waiting.map(b => (
                <tr key={b.id}><td style={{ ...td, color: '#B91C1C' }}>{b.batch_id || 'Batch'} · not started → cancelled (batch removed)</td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: '#B91C1C' }}>{r1(parseFloat(b.kg) || 0)} kg</td></tr>
              ))}
              <tr><td style={{ ...td, color: unsplit > 0.05 ? '#B91C1C' : 'var(--text-tertiary)' }}>Not split yet → cancelled</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: unsplit > 0.05 ? '#B91C1C' : 'var(--text-tertiary)' }}>{r1(unsplit)} kg</td></tr>
            </tbody>
          </table>
        )}
        {nothing ? (
          <div style={{ background: 'var(--warning-light)', border: '1px solid var(--warning)', borderRadius: 8, padding: '9px 14px', fontSize: 13, marginBottom: 12 }}>
            Nothing to cancel — every batch has started and the whole qty is split.
          </div>
        ) : (<>
          <div className="form-group" style={{ marginBottom: 10 }}>
            <label>Why? *</label>
            <div className="ord-pills">
              {[...CANCEL_REASONS, 'Other'].map(r => (
                <button key={r} type="button" className={'ord-pill' + (pick === r ? ' on' : '')} onClick={() => setPick(r)}>{r === 'Other' ? 'Other…' : r}</button>
              ))}
            </div>
            {pick === 'Other' && <input autoFocus value={other} maxLength={200} placeholder="Write the reason" style={{ marginTop: 8 }} onChange={e => setOther(e.target.value)} />}
          </div>
          <div className="form-group" style={{ marginBottom: 10 }}>
            <label>Note (optional)</label>
            <input value={note} maxLength={500} onChange={e => setNote(e.target.value)} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
            {keepKg >= 0.5
              ? `The order goes on with ${r1(keepKg)} kg (its qty becomes ${r1(keepKg)} kg; Mtr and Taka in proportion). `
              : 'Nothing is running, so the whole order moves to the Cancelled tab (kept, not deleted). '}
            Who / when / why go into Order Changes; the unit's sheet and bell show it.
          </div>
        </>)}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}>Back</button>
          {!nothing && (
            <button disabled={saving || !reason || batches === null} onClick={() => onSave(reason, note.trim())}
              style={{ background: 'var(--danger)', color: '#fff', border: 'none', padding: '8px 14px', borderRadius: 6, fontWeight: 700, cursor: 'pointer', opacity: saving || !reason || batches === null ? 0.5 : 1 }}>
              {saving ? 'Saving…' : `✕ Cancel ${r1(cancelKg)} kg`}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// 👤 Re-assign the supervisor of an order that is already split:
//   Only the name · Change the steps still to come (done steps locked) · Start again as a new batch
const REASSIGN_REASONS = ['Wrong supervisor', 'Supervisor on leave', 'Workload', 'Process change']
const RA_TAIL = ['Qa', 'Packing', 'Dispatch']
type RaStep = { code: string; machine: string }
function ReassignModal({ order, supervisors, machines, processList, saving, onClose, onSave }: {
  order: any; supervisors: any[]; machines: any[]; processList: any[]; saving: boolean
  onClose: () => void; onSave: (body: Record<string, any>) => void
}) {
  const [sup, setSup] = useState('')
  const [mode, setMode] = useState<'name' | 'steps' | 'restart'>('name')
  const [info, setInfo] = useState<any[] | null>(null)
  const [edit, setEdit] = useState<Record<string, { work: RaStep[]; qa: boolean }>>({})
  const [restartSel, setRestartSel] = useState<Set<string>>(new Set())
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')
  const [note, setNote] = useState('')
  const [addSel, setAddSel] = useState<Record<string, string>>({})
  const reason = pick === 'Other' ? other.trim() : pick
  const pName = (c: string) => processList.find((p: any) => p.code === c)?.name || c
  const mName = (id: string) => machines.find((m: any) => m.id === id)?.name || ''
  const cc = (c: any) => canonicalCode(String(c || ''))

  useEffect(() => {
    let off = false
    fetch(`/api/batches?order_id=${order.id}`, { cache: 'no-store' }).then(r => r.json()).then(d => {
      if (off) return
      const pm: Record<string, string[]> = order.process_machines || {}
      const list = ((d.data || []) as any[]).filter(b => b.status !== 'reprocessed').map(b => {
        const route: string[] = ((b.process_route?.length ? b.process_route : order.process_route) || []).map(cc).filter(Boolean)
        const cur = b.current_process ? cc(b.current_process) : ''
        const finished = b.status === 'done' || b.status === 'written-off' || !!b.is_done
        const blocked = b.status === 'repairing' ? 'in Repairing — its route is set there'
          : (b.status === 'faulty' || b.is_faulty) ? 'faulty — handle it on the Faulty page' : ''
        const started = !!cur || !!b.sent_at || b.status !== 'pending'
        const idx = cur ? Math.max(0, route.indexOf(cur)) : 0
        const done = cur ? route.slice(0, idx) : []
        const tail = route.slice(idx)
        const map: Record<string, string> = b.process_machine_map || {}
        const doneAt: Record<string, string> = {}
        for (const bp of (b.batch_processes || []) as any[]) if (bp.done_at) doneAt[cc(bp.process_code)] = bp.done_at
        return { id: b.id, batch_id: b.batch_id, kg: b.kg, cur, finished, blocked, started, done, map, doneAt,
          atTail: !!cur && RA_TAIL.includes(cur),
          work: tail.filter(c => !RA_TAIL.includes(c)).map(code => ({ code, machine: map[code] || (pm[code] || [])[0] || '' })),
          qa: tail.includes('Qa') || (!cur && route.includes('Qa')) }
      })
      setInfo(list)
      setEdit(Object.fromEntries(list.map(x => [x.id, { work: x.work, qa: x.qa }])))
      setRestartSel(new Set(list.filter(x => x.started && !x.finished && !x.blocked).map(x => x.id)))
    }).catch(() => { if (!off) setInfo([]) })
    return () => { off = true }
  }, [order.id])   // eslint-disable-line react-hooks/exhaustive-deps

  const editable = (info || []).filter(x => !x.finished && !x.blocked && !x.atTail)
  const restartable = (info || []).filter(x => x.started && !x.finished && !x.blocked)
  const setWork = (id: string, fn: (w: RaStep[]) => RaStep[]) => setEdit(p => ({ ...p, [id]: { ...p[id], work: fn(p[id].work) } }))
  const copyToOthers = (from: any) => setEdit(p => {
    const n = { ...p }
    for (const x of editable) if (x.id !== from.id)
      n[x.id] = { qa: p[from.id].qa, work: p[from.id].work.filter(s => !x.done.includes(s.code)).map(s => ({ ...s })) }
    return n
  })
  const missing = mode === 'steps' ? editable.flatMap(x => (edit[x.id]?.work || []).filter(s => MACHINE_REQUIRED.includes(s.code) && !s.machine).map(s => `${x.batch_id}: ${s.code}`)) : []
  const canSave = !!sup && sup !== order.supervisor_id && info !== null && !saving
    && (mode === 'name' || (!!reason && (mode === 'steps' ? editable.length > 0 && !missing.length : restartSel.size > 0)))
  const save = () => onSave({
    supervisor_id: sup, mode, reason, note: note.trim(),
    ...(mode === 'steps' ? { batches: editable.map(x => ({ id: x.id, tail: edit[x.id].work.map(s => s.code), qa: edit[x.id].qa,
      map: Object.fromEntries(edit[x.id].work.filter(s => s.machine).map(s => [s.code, s.machine])) })) } : {}),
    ...(mode === 'restart' ? { restart: [...restartSel] } : {}),
  })
  const machOpts = (code: string) => {
    const pref: string[] = (order.process_machines || {})[code] || []
    const act = machines.filter((m: any) => m.is_active !== false)
    return [...act.filter((m: any) => pref.includes(m.id)), ...act.filter((m: any) => !pref.includes(m.id)).sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)))]
  }
  const curSup = supervisors.find(s => s.id === order.supervisor_id)?.name || '—'
  const opt = (k: 'name' | 'steps' | 'restart', t: string, d: string, off?: string) => (
    <div className={'ra-opt' + (mode === k ? ' on' : '') + (off ? ' off' : '')} onClick={() => !off && setMode(k)}>
      <div className="ra-dot" /><div><b>{t}</b><span>{off || d}</span></div>
    </div>
  )
  const stepRow = (x: any, s: RaStep, i: number, n: number) => {
    const isHere = !!x.cur && i === 0 && s.code === x.cur
    const was = x.map[s.code]
    return (
      <div key={s.code} className={'ra-st' + (isHere ? ' now' : '')}>
        <div className="ra-mv">
          {!isHere && <>
            <button className="xs" disabled={i === 0 || (i === 1 && !!x.cur && edit[x.id].work[0]?.code === x.cur)} onClick={() => setWork(x.id, w => { const a = [...w]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; return a })}>↑</button>
            <button className="xs" disabled={i === n - 1} onClick={() => setWork(x.id, w => { const a = [...w]; [a[i], a[i + 1]] = [a[i + 1], a[i]]; return a })}>↓</button>
          </>}
          {isHere && <span style={{ fontSize: 13 }}>▶</span>}
        </div>
        <div><span className="ra-code">{s.code}</span> {pName(s.code)}</div>
        <div>
          {MACHINE_REQUIRED.includes(s.code) ? (<>
            <select value={s.machine} onChange={e => setWork(x.id, w => w.map((y, j) => j === i ? { ...y, machine: e.target.value } : y))}>
              <option value="">— pick machine —</option>
              {machOpts(s.code).map((m: any) => <option key={m.id} value={m.id}>{m.name}{m.capacity && !/kg/i.test(m.name) ? ` (${m.capacity}kg)` : ''}</option>)}
            </select>
            {was && was !== s.machine && <div className="ra-mini">was: {mName(was)} · its plan no. there is cleared</div>}
          </>) : <span className="ra-mini">no machine</span>}
        </div>
        <div style={{ textAlign: 'right' }}>
          {isHere ? <span className="ra-mini" style={{ color: '#185FA5', fontWeight: 700 }}>batch is here</span> : null}
          <button className="xs" title="Remove this step" onClick={() => setWork(x.id, w => w.filter((_, j) => j !== i))}>✕</button>
        </div>
      </div>
    )
  }
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 720 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">👤 Re-assign supervisor — {order.order_number}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '9px 14px', marginBottom: 12, fontSize: 13 }}>
          {[order.sub_party || order.party, order.article, order.color, `${order.qty_kg} kg`, info ? `${info.length} batch${info.length === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' · ')}
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', marginBottom: 12 }}>
          <div className="form-group" style={{ flex: 1 }}><label>Now</label><input value={curSup} disabled /></div>
          <div style={{ paddingBottom: 8 }}>→</div>
          <div className="form-group" style={{ flex: 1 }}><label>New supervisor *</label>
            <select value={sup} onChange={e => setSup(e.target.value)}>
              <option value="">— pick —</option>
              {supervisors.filter(s => s.id !== order.supervisor_id).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        </div>
        <div className="ra-h">What changes?</div>
        {opt('name', 'Only the name', 'Route, machines, plan numbers, dates and where the batch is stay the same.')}
        {opt('steps', 'Change the steps still to come', 'Done steps stay. Pick the route and machines from the step it is at now.',
          info && !editable.length ? 'No batch whose steps can change (finished, at Packing / Dispatch, faulty or in Repairing).' : undefined)}
        {opt('restart', 'Start again as a new batch', 'Batch stops (kept as ⟳ Reprocessed). Fabric goes to the Repairing list to split again.',
          info && !restartable.length ? 'No running batch — not-started batches just change their steps.' : undefined)}

        {info === null && <div className="ra-mini" style={{ padding: 10 }}>Loading batches…</div>}

        {mode === 'steps' && editable.map((x, bi) => {
          const e = edit[x.id]; if (!e) return null
          const addable = processList.map((p: any) => p.code).filter((c: string) => !RA_TAIL.includes(c) && !x.done.includes(c) && !e.work.some(s => s.code === c))
          const atMachine = !!x.cur && MACHINE_REQUIRED.includes(x.cur) && e.work[0]?.code === x.cur
          return (
            <div key={x.id} style={{ marginTop: 10 }}>
              <div className="ra-h" style={{ display: 'flex', alignItems: 'center' }}>
                <span style={{ flex: 1 }}>{x.batch_id} · {parseFloat(x.kg) || 0} kg — {x.cur ? `at ${x.cur}` : 'not started'}</span>
                {bi === 0 && editable.length > 1 && <button className="xs" onClick={() => copyToOthers(x)}>Copy these steps to the other batches</button>}
              </div>
              <div className="ra-steps">
                {x.done.map((c: string) => (
                  <div key={c} className="ra-st done">
                    <div className="ra-mv">✓</div>
                    <div><span className="ra-code">{c}</span> {pName(c)}</div>
                    <div>{mName(x.map[c])}{x.doneAt[c] ? `${mName(x.map[c]) ? ' · ' : ''}done ${new Date(x.doneAt[c]).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })}` : ''}</div>
                    <div style={{ textAlign: 'right' }} className="ra-mini">🔒 locked</div>
                  </div>
                ))}
                {e.work.map((s, i) => stepRow(x, s, i, e.work.length))}
                <div className="ra-st add">
                  <div />
                  <div style={{ gridColumn: 'span 3', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <select value={addSel[x.id] || ''} onChange={ev => setAddSel(p => ({ ...p, [x.id]: ev.target.value }))} style={{ maxWidth: 220 }}>
                      <option value="">➕ Add step…</option>
                      {addable.map((c: string) => <option key={c} value={c}>{c} — {pName(c)}</option>)}
                    </select>
                    <button className="xs" disabled={!addSel[x.id]} onClick={() => {
                      const c = addSel[x.id]; if (!c) return
                      setWork(x.id, w => [...w, { code: c, machine: ((order.process_machines || {})[c] || [])[0] || '' }]); setAddSel(p => ({ ...p, [x.id]: '' }))
                    }}>Add</button>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, marginLeft: 'auto', textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>
                      <input type="checkbox" checked={e.qa} onChange={ev => setEdit(p => ({ ...p, [x.id]: { ...p[x.id], qa: ev.target.checked } }))} style={{ width: 'auto', margin: 0 }} />
                      goes through QA
                    </label>
                  </div>
                </div>
                <div className="ra-st fixed"><div /><div><span className="ra-code">Packing</span> → <span className="ra-code">Dispatch</span></div><div /><div style={{ textAlign: 'right' }} className="ra-mini">always last</div></div>
              </div>
              {atMachine && (
                <div className="ra-warn">⚠ <b>{x.cur} is where the batch is now</b> — change its machine only if {pName(x.cur).toLowerCase()} has not started on the machine. If it has, keep {x.cur} as it is and change only the steps after it.</div>
              )}
            </div>
          )
        })}
        {mode === 'steps' && (info || []).filter(x => !editable.includes(x)).map(x => (
          <div key={x.id} className="ra-mini" style={{ marginTop: 6 }}>{x.batch_id}: {x.finished ? 'finished' : x.blocked || (x.atTail ? `at ${x.cur} — steps can't change` : '')} — keeps its steps</div>
        ))}

        {mode === 'restart' && (
          <div style={{ marginTop: 10 }}>
            <div className="ra-h">Which batches start again?</div>
            {restartable.map(x => (
              <label key={x.id} className="ra-bl">
                <input type="checkbox" checked={restartSel.has(x.id)} style={{ width: 'auto', margin: 0 }}
                  onChange={() => setRestartSel(p => { const n = new Set(p); n.has(x.id) ? n.delete(x.id) : n.add(x.id); return n })} />
                <b>{x.batch_id}</b> · {parseFloat(x.kg) || 0} kg · {x.cur ? `at ${x.cur}` : 'sent'} → stops (kept as ⟳ Reprocessed); its fabric goes to Repairing as {x.batch_id}-R
              </label>
            ))}
            <div className="ra-mini">The new supervisor picks the route and machines on the Repairing Order page and splits it — then machine sheet → Date Calculator → First Process as usual.</div>
          </div>
        )}

        {mode !== 'name' && (<>
          <div className="form-group" style={{ margin: '12px 0 8px' }}>
            <label>Why? *</label>
            <div className="ord-pills">
              {[...REASSIGN_REASONS, 'Other'].map(r => (
                <button key={r} type="button" className={'ord-pill' + (pick === r ? ' on' : '')} onClick={() => setPick(r)}>{r === 'Other' ? 'Other…' : r}</button>
              ))}
            </div>
            {pick === 'Other' && <input autoFocus value={other} maxLength={200} placeholder="Write the reason" style={{ marginTop: 8 }} onChange={e => setOther(e.target.value)} />}
          </div>
          <div className="form-group" style={{ marginBottom: 8 }}><label>Note (optional)</label><input value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></div>
        </>)}
        {missing.length > 0 && <div className="ra-warn">Pick a machine for: {missing.join(', ')}</div>}
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '6px 0 12px', lineHeight: 1.6 }}>
          {mode === 'name' ? 'The name changes on every page at once (Supervisor, FMS, Splitted Orders, Machine sheet, Date Calculator). Nothing else moves. Saved in Order Changes.'
            : mode === 'steps' ? 'After save: a step whose machine changed leaves the old machine’s sheet (its plan no. is cleared) and waits on the new one for a plan no. · the Date Calculator plans the batch again · done steps keep their done dates · saved in Order Changes.'
            : 'Saved in Order Changes. The order is done when the new batch is done.'}
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!canSave} onClick={save}>
            {saving ? 'Saving…' : mode === 'steps' ? '✓ Re-assign & change steps' : mode === 'restart' ? '✓ Re-assign & start again' : '✓ Re-assign'}
          </button>
        </div>
      </div>
    </div>
  )
}
