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

// ── Column definitions ──────────────────────────────────────────────────────

const ORDERS_COL_WIDTHS_KEY = 'dyeflow_orders_col_widths'
const COLUMNS = [
  { key: 'created_at',      label: 'TIMESTAMP',      defaultWidth: 140 },
  { key: 'order_number',    label: 'ORDER #',         defaultWidth: 140 },
  { key: 'party',           label: 'PARTY',           defaultWidth: 150 },
  { key: 'sub_party',       label: 'SUB PARTY',       defaultWidth: 130 },
  { key: 'sales_person',    label: 'SALES PERSON',    defaultWidth: 130 },
  { key: 'article',         label: 'ARTICLE',         defaultWidth: 150 },
  { key: 'blend',           label: 'BLEND',           defaultWidth: 120 },
  { key: 'width',           label: 'WIDTH',           defaultWidth: 80  },
  { key: 'gsm',             label: 'GSM',             defaultWidth: 80  },
  { key: 'color',           label: 'COLOR',           defaultWidth: 120 },
  { key: 'lab_no',          label: 'LAB NO.',         defaultWidth: 100 },
  { key: 'lot_no',          label: 'LOT NO.',         defaultWidth: 100 },
  { key: 'challan_no',      label: 'CHALLAN NO.',     defaultWidth: 110 },
  { key: 'qty_kg',          label: 'QTY (KG)',        defaultWidth: 90  },
  { key: 'qty_mtr',         label: 'QTY (MTR)',       defaultWidth: 90  },
  { key: 'no_of_taka',      label: 'TAKA',            defaultWidth: 80  },
  { key: 'type_of_finish',  label: 'FINISH',          defaultWidth: 100 },
  { key: 'type_of_packing', label: 'PACKING',         defaultWidth: 100 },
  { key: 'remarks',         label: 'REMARKS',         defaultWidth: 200 },
  { key: 'hold_approval',   label: 'HOLD/APPROVAL',   defaultWidth: 130 },
  { key: 'hold_reason',     label: 'HOLD REMARK',     defaultWidth: 150 },
  { key: 'supervisor',      label: 'SUPERVISOR',      defaultWidth: 120 },
  { key: 'process_route',   label: 'PROCESS ROUTE',   defaultWidth: 200 },
  { key: 'machine',         label: 'MACHINE',         defaultWidth: 180 },
  { key: 'status',          label: 'STATUS',          defaultWidth: 100 },
  { key: 'actions',         label: 'ACTIONS',         defaultWidth: 300 },
]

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

    // Load batch allocations to determine "Fully Splitted" state
    if (ordersRes.data?.length) {
      try {
        const batchRes = await fetch('/api/batches', { cache: 'no-store' }).then(r => r.json())
        const batchMap: Record<string, number> = {}
        for (const b of (batchRes.data || [])) {
          if (b.status === 'reprocessed') continue   // its kg is counted on the -R batch
          batchMap[b.order_id] = (batchMap[b.order_id] || 0) + (parseFloat(b.kg) || 0)
        }
        setAllocations(batchMap)
      } catch {}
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
    return String(o[key] ?? '')
  }, [machines, supervisors, processList, machineLines])

  const filtered = useMemo(() => {
    let list = [...orders]
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase()
      list = list.filter(o =>
        Object.values(o).some(v => String(v ?? '').toLowerCase().includes(q))
      )
    }
    if (statusFilter  !== 'all') list = list.filter(o => o.status  === statusFilter)
    if (articleFilter !== 'all') list = list.filter(o => o.article === articleFilter)
    Object.entries(colFilters).forEach(([key, val]) => {
      if (!val.trim()) return
      const q = val.toLowerCase()
      list = list.filter(o => getColumnText(o, key).toLowerCase().includes(q))
    })
    return list
  }, [orders, searchTerm, statusFilter, articleFilter, colFilters, getColumnText])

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
      setSelectedOrder({ ...enriched, _allocatedKg: allocatedKg, _existingBatchCount: existingBatches.length })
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
    const toProcess = filtered.filter(o => selectedIds.has(o.id) && (o.process_route || []).length > 0)
    const skipped   = filtered.filter(o => selectedIds.has(o.id) && !(o.process_route || []).length)
    if (toProcess.length === 0) {
      alert('No selected orders have a route assigned. Assign routes first.')
      return
    }
    const msg = 'Full Split ' + toProcess.length + ' order(s) as single batches?' +
      (skipped.length > 0 ? ' (' + skipped.length + ' skipped — no route assigned)' : '')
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
      height: 'calc(100vh - 42px)', padding: '16px 20px 0', gap: 0 }}>

      {/* ── Filter bar ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0,
        marginBottom: 10, flexWrap: 'nowrap', background: 'var(--bg-secondary)',
        borderRadius: 8, padding: '8px 14px', border: '1px solid var(--border-light)' }}>
        <input
          value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
          placeholder="Search orders…"
          style={{ flex: '1 1 auto', minWidth: 160, maxWidth: 280, padding: '6px 10px',
            fontSize: 12, border: '1px solid var(--border-medium)', borderRadius: 5,
            background: 'var(--bg-primary)', color: 'var(--text-primary)' }}
        />
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
          style={{ padding: '6px 10px', fontSize: 12, border: '1px solid var(--border-medium)',
            borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-primary)', width: 130 }}>
          <option value="all">All Status</option>
          {Object.entries(STATUS_MAP).map(([v, b]) =>
            <option key={v} value={v}>{b.label}</option>)}
        </select>
        <select value={articleFilter} onChange={e => setArticleFilter(e.target.value)}
          style={{ padding: '6px 10px', fontSize: 12, border: '1px solid var(--border-medium)',
            borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-primary)', width: 130 }}>
          <option value="all">All Articles</option>
          {uniqueArticles.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
        <button className="edit-only" onClick={() => router.push('/import')}
          style={{ padding: '6px 12px', fontSize: 12, border: '1px solid var(--border-medium)',
            borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-primary)', cursor: 'pointer' }}>
          📄 Import Excel
        </button>
        <button className="edit-only" onClick={openNewModal}
          style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, border: 'none',
            borderRadius: 5, background: 'var(--accent)', color: '#fff', cursor: 'pointer' }}>
          + New Order
        </button>
        <button className="edit-only" onClick={() => setPriorityMode(m => !m)}
          style={{ padding: '6px 12px', fontSize: 12, fontWeight: priorityMode ? 700 : 500,
            border: `1px solid ${priorityMode ? 'var(--purple)' : 'var(--border-medium)'}`,
            borderRadius: 5,
            background: priorityMode ? 'var(--purple-light)' : 'var(--bg-primary)',
            color: priorityMode ? 'var(--purple)' : 'var(--text-primary)', cursor: 'pointer' }}>
          {priorityMode ? '✔ Priority Mode' : '↕ Set Priority'}
        </button>
        {isAdmin && (
          <button onClick={assignFromMap} disabled={assigningMap}
            title="Give every open order that has no supervisor the one from Setup → Article → Supervisor Map"
            style={{ padding: '6px 10px', fontSize: 13, border: '1px solid var(--border-medium)', borderRadius: 5,
              background: 'var(--bg-primary)', color: 'var(--text-primary)', cursor: 'pointer' }}>
            {assigningMap ? '…' : '👤 Assign from map'}
          </button>
        )}
        <RefreshStamp style={{ marginRight: 6 }} />
        <button onClick={() => loadAll()} title="Refresh"
          style={{ padding: '6px 10px', fontSize: 13, border: '1px solid var(--border-medium)',
            borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
          ⟳
        </button>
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
      {someSelected && (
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
          <button className="small danger" onClick={() => { setBulkAction('hold'); setShowBulkModal(true) }}>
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
          <div style={{ width: 1, height: 20, background: 'var(--border-light)' }} />
          <button className="small danger" onClick={() => { setBulkAction('delete'); setShowBulkModal(true) }}>
            🗑 Delete
          </button>
        </div>
      )}

      {/* ── Table ── */}
      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', borderRadius: 8,
        border: '1px solid var(--border-light)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
              {/* Filter row */}
              <tr style={{ background: 'var(--bg-secondary)' }}>
                <th style={{ width: 40, minWidth: 40, padding: 6,
                  borderBottom: '1px solid var(--border-light)',
                  borderRight:  '1px solid var(--border-light)', textAlign: 'center' }}>
                  <input type="checkbox" checked={allSelected}
                    ref={el => { if (el) el.indeterminate = someSelected && !allSelected }}
                    onChange={() => allSelected ? deselectAll() : selectAll()}
                    style={{ width: 14, height: 14, cursor: 'pointer', accentColor: 'var(--accent)' }} />
                </th>
                {COLUMNS.map(col => (
                  <th key={`f-${col.key}`}
                    style={{ padding: '6px 8px',
                      borderBottom: '1px solid var(--border-light)',
                      borderRight:  '1px solid var(--border-light)',
                      width: colWidths[col.key], minWidth: colWidths[col.key], maxWidth: colWidths[col.key] }}>
                    {col.key !== 'actions' && (
                      <input value={colFilters[col.key] || ''} placeholder="Filter…"
                        onChange={e => setColFilters(p => ({ ...p, [col.key]: e.target.value }))}
                        style={{ width: '100%', padding: '3px 6px', fontSize: 11,
                          border: '1px solid var(--border-medium)', borderRadius: 4,
                          background: 'var(--bg-primary)', color: 'var(--text-primary)' }} />
                    )}
                  </th>
                ))}
              </tr>
              {/* Header row */}
              <tr style={{ background: 'var(--bg-secondary)' }}>
                <th style={{ width: 40, minWidth: 40, padding: '8px 6px', textAlign: 'center',
                  fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase',
                  borderBottom: '2px solid var(--border-light)',
                  borderRight:  '1px solid var(--border-light)' }}>#</th>
                {COLUMNS.map(col => (
                  <th key={col.key}
                    style={{ padding: '8px 10px', textAlign: 'left', fontSize: 10, fontWeight: 700,
                      color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em',
                      borderBottom: '2px solid var(--border-light)',
                      borderRight:  '1px solid var(--border-light)',
                      width: colWidths[col.key], minWidth: colWidths[col.key], maxWidth: colWidths[col.key],
                      position: 'relative', userSelect: 'none' }}>
                    {col.label}
                    <div onMouseDown={e => {
                      e.preventDefault()
                      setResizing({ key: col.key, startX: e.pageX, startW: colWidths[col.key] })
                    }} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 8,
                      cursor: 'col-resize', zIndex: 1 }} />
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length + 1}
                    style={{ padding: 48, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 14 }}>
                    {orders.length === 0
                      ? 'No orders yet. Click "+ New Order" to get started.'
                      : 'No orders match your filters.'}
                  </td>
                </tr>
              ) : filtered.map((order, idx) => {
                const sup     = supervisors.find(s => s.id === order.supervisor_id)
                const machLines = machineLines(order)
                const selected = selectedIds.has(order.id)
                return (
                  <tr key={order.id || idx}
                    draggable={priorityMode}
                    onDragStart={priorityMode ? () => setDragIdx(idx) : undefined}
                    onDragEnter={priorityMode ? () => setDragOver(idx) : undefined}
                    onDragOver={priorityMode  ? e => e.preventDefault() : undefined}
                    onDrop={priorityMode      ? handleDrop : undefined}
                    onDragEnd={priorityMode   ? () => { setDragIdx(null); setDragOver(null) } : undefined}
                    style={{
                      background: selected
                        ? 'var(--accent-light)'
                        : dragOver === idx && dragIdx !== idx
                        ? 'var(--purple-light)'
                        : idx % 2 === 0 ? 'var(--bg-primary)' : 'var(--bg-secondary)',
                      outline: dragOver === idx && dragIdx !== idx ? '2px solid var(--purple)' : 'none',
                      opacity: dragIdx === idx ? 0.4 : 1,
                      cursor:  priorityMode ? 'grab' : 'default',
                      transition: 'background 0.1s',
                    }}>
                    <td style={tdCk} onClick={e => { if (e.target === e.currentTarget) toggleSelect(order.id) }}>
                      <input type="checkbox" checked={selected} onChange={() => toggleSelect(order.id)}
                        style={{ width: 14, height: 14, cursor: 'pointer', accentColor: 'var(--accent)' }} />
                    </td>

                    <td style={{ ...td, width: colWidths.created_at, fontSize: 11, color: 'var(--text-tertiary)' }}>
                      {fmtDate(order.created_at)}
                    </td>
                    <td style={{ ...td, width: colWidths.order_number, fontWeight: 700, color: 'var(--accent)' }}>
                      {order.order_number || '-'}
                    </td>
                    <td style={{ ...td, width: colWidths.party }}>
                      {order.party ? (
                        <a href={`/party/${encodeURIComponent(order.party)}`}
                          style={{ color: 'var(--text-primary)', textDecoration: 'none', fontWeight: 500 }}
                          onMouseEnter={e => { (e.target as HTMLElement).style.color = 'var(--accent)' }}
                          onMouseLeave={e => { (e.target as HTMLElement).style.color = 'var(--text-primary)' }}>
                          {order.party}
                        </a>
                      ) : '-'}
                    </td>
                    <td style={{ ...td, width: colWidths.sub_party,       color: 'var(--text-secondary)' }}>{order.sub_party       || '-'}</td>
                    <td style={{ ...td, width: colWidths.sales_person                                   }}>{order.sales_person    || '-'}</td>
                    <td style={{ ...td, width: colWidths.article,          fontWeight: 500               }}>{order.article         || '-'}</td>
                    <td style={{ ...td, width: colWidths.blend,            color: 'var(--text-secondary)', fontSize: 11 }}>{order.blend || '-'}</td>
                    <td style={{ ...td, width: colWidths.width                                           }}>{order.width           || '-'}</td>
                    <td style={{ ...td, width: colWidths.gsm                                             }}>{order.gsm             || '-'}</td>
                    <td style={{ ...td, width: colWidths.color                                           }}>{order.color           || '-'}</td>
                    <td style={{ ...td, width: colWidths.lab_no,           fontSize: 11                  }}><LabNoCell value={order.lab_no} /></td>
                    <td style={{ ...td, width: colWidths.lot_no,           fontSize: 11                  }}>{order.lot_no          || '-'}</td>
                    <td style={{ ...td, width: colWidths.challan_no,       fontSize: 11                  }}>{order.challan_no      || '-'}</td>
                    <td style={{ ...td, width: colWidths.qty_kg,           fontWeight: 600               }}>{order.qty_kg          || '-'}</td>
                    <td style={{ ...td, width: colWidths.qty_mtr                                         }}>{order.qty_mtr         || '-'}</td>
                    <td style={{ ...td, width: colWidths.no_of_taka                                      }}>{order.no_of_taka      || '-'}</td>
                    <td style={{ ...td, width: colWidths.type_of_finish                                  }}>{order.type_of_finish  || '-'}</td>
                    <td style={{ ...td, width: colWidths.type_of_packing                                 }}>{order.type_of_packing || '-'}</td>
                    <td style={{ ...td, width: colWidths.remarks, overflow: 'hidden', textOverflow: 'ellipsis' }}
                      title={order.remarks || ''}>{order.remarks || '-'}</td>

                    <td style={{ ...td, width: colWidths.hold_approval }}>
                      {order.hold_approval === 'Hold' ? (
                        <span style={{ padding: '3px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600,
                          background: 'var(--danger-light)', color: 'var(--danger)' }}>Hold</span>
                      ) : order.hold_approval === '1st Batch Approval' ? (
                        <span style={{ padding: '3px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600,
                          background: 'var(--warning-light)', color: 'var(--warning)' }}>1st Batch</span>
                      ) : '-'}
                    </td>
                    <td style={{ ...td, width: colWidths.hold_reason, overflow: 'hidden', textOverflow: 'ellipsis' }}
                      title={order.hold_reason || ''}>{order.hold_reason || '-'}</td>

                    <td style={{ ...td, width: colWidths.supervisor }}>{sup?.name || '-'}</td>

                    <td style={{ ...td, width: colWidths.process_route }}>
                      {(order.process_route || []).length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                          {(order.process_route as string[]).map((code, i) => {
                            const proc = processList.find((p: any) => p.code === code)
                            return (
                              <span key={i} style={{ background: 'var(--accent-light)',
                                color: 'var(--accent-dark)', padding: '2px 6px',
                                borderRadius: 4, fontSize: 10, fontWeight: 600 }}>
                                {proc?.name || code}
                              </span>
                            )
                          })}
                        </div>
                      )}
                    </td>

                    <td style={{ ...td, width: colWidths.machine, overflow: 'hidden' }}>
                      {/* every machine the supervisor picked, per process (process_machines), in route order */}
                      {machLines.map(l => (
                        <div key={l.code} style={{ display: 'flex', gap: 4, alignItems: 'flex-start', marginBottom: 3, flexWrap: 'wrap' }}>
                          {l.code && <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', minWidth: 18 }}>{l.code}</span>}
                          {l.names.map(n => (
                            <span key={n} style={{ background: 'var(--purple-light)', color: 'var(--purple)',
                              padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, whiteSpace: 'normal' }}>{n}</span>
                          ))}
                        </div>
                      ))}
                    </td>

                    <td style={{ ...td, width: colWidths.status }}>
                      <StatusBadge status={order.status || 'new'} />
                    </td>

                    <td style={{ ...td, width: colWidths.actions }}>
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
                        <button className="xs" onClick={() => openViewModal(order)}>View</button>
                        <button className="xs edit-only" onClick={() => openEditModal(order)}>Edit</button>
                        <button className="xs primary edit-only" onClick={() => openAssignModal(order)}>
                          {order.supervisor_id ? 'Re-assign' : 'Assign'}
                        </button>
                        {order.supervisor_id && (order.process_route || []).length > 0 && (() => {
                          const allocated = allocations[order.id] || 0
                          const qtyKg     = parseFloat(order.qty_kg) || 0
                          const isFull    = qtyKg > 0 && (qtyKg - allocated) < 0.5
                          if (isFull) return (
                            <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px',
                              background: 'var(--success-light)', color: 'var(--success)',
                              borderRadius: 4, border: '1px solid var(--success)', whiteSpace: 'nowrap' }}>
                              ✅ Fully Splitted
                            </span>
                          )
                          return (<>
                            <button className="xs primary edit-only" onClick={() => openSplitModal(order)}>Split</button>
                            <button className="xs edit-only" title="Equal batches sized for the Dyeing machine (Machine calculation sheet)"
                              style={{ background: '#0F766E', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 600 }}
                              onClick={() => setAutoSplitOrder(order)}>
                              🧮 Auto Split
                            </button>
                            <button className="xs edit-only"
                              style={{ background: '#7C3AED', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 600 }}
                              onClick={() => doFullSplit(order)}
                              disabled={saving}>
                              ⚡ Full Split
                            </button>
                          </>)
                        })()}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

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
                  <option value="1st Batch Approval">1st Batch Approval</option>
                </select>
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
                ['Article',     selectedOrder.article],
                ['Color',       selectedOrder.color],
                ['Blend',       selectedOrder.blend],
                ['Qty (Kg)',    selectedOrder.qty_kg],
                ['Qty (Mtr)',   selectedOrder.qty_mtr],
                ['No. of Taka', selectedOrder.no_of_taka],
                ['Lab No.',     selectedOrder.lab_no],
                ['Challan No.', selectedOrder.challan_no],
                ['Remarks',     selectedOrder.remarks],
                ['Supervisor',  supervisors.find(s => s.id === selectedOrder.supervisor_id)?.name || '-'],
                ['Machine',     machines.find(m => m.id === selectedOrder.machine_id)?.name || '-'],
                ['Hold',        selectedOrder.hold_approval || '-'],
                ['Hold Reason', selectedOrder.hold_reason   || '-'],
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
        <AutoSplitModal order={autoSplitOrder} onClose={() => setAutoSplitOrder(null)}
          onSaved={msg => { setAutoSplitOrder(null); showToast(msg); loadAll() }} />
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
        <div className="modal-overlay" onClick={() => setShowBulkModal(false)}>
          <div className="modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">
                {bulkAction === 'assign' && '👤 Assign Supervisor'}
                {bulkAction === 'hold'   && '⏸ Put on Hold'}
                {bulkAction === 'delete' && '🗑 Delete Orders'}
              </span>
              <button className="small" onClick={() => setShowBulkModal(false)}>✕</button>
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
              <button onClick={() => setShowBulkModal(false)}>Cancel</button>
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

  const add    = () => setSplitParts(p => [...p, { kg: 0, mtr: 0, taka: 0, machine_id: allMachineOptions[0]?.id || '', sub_prod_no: '' }])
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
          <span className="modal-title">Split Order — {order.order_number}</span>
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
        <div style={{ background: ok ? 'var(--success-light)' : 'var(--danger-light)',
          color: ok ? 'var(--success)' : 'var(--danger)',
          borderRadius: 8, padding: '7px 14px', marginBottom: 10, fontSize: 13, fontWeight: 500 }}>
          This split: {totalKg.toFixed(1)} Kg · Remaining after save: {remaining.toFixed(1)} Kg {ok ? '✓' : '⚠ (partial split)'}
        </div>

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
                <td style={{ padding: '6px 8px', fontSize: 12, fontWeight: 600 }}>New #{i + 1}</td>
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
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <button className="small" onClick={add}>➕ Add Batch</button>
          <button className="small" onClick={balance}>Auto-Balance</button>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="primary" onClick={onSave} disabled={saving}>
            {saving ? 'Saving…' : '✓ Save Splits'}
          </button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

// ── Style constants ───────────────────────────────────────────────────────────

const td: React.CSSProperties = {
  padding: '10px 10px',
  fontSize: 12,
  color: 'var(--text-primary)',
  borderBottom: '1px solid var(--border-light)',
  borderRight:  '1px solid var(--border-light)',
  whiteSpace: 'normal',
  wordBreak: 'break-word',
  verticalAlign: 'middle',
}

const tdCk: React.CSSProperties = {
  width: 40, minWidth: 40, maxWidth: 40,
  padding: '8px 6px', textAlign: 'center',
  borderBottom: '1px solid var(--border-light)',
  borderRight:  '1px solid var(--border-light)',
}
