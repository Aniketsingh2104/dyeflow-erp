'use client'
// Order Sheet (a unit's / party's sheet → orders). New look (Dec 2026):
//   • tabs: All · Drafts · Sent to office · Orders · Returned
//   • Status is the 2nd column, in plain words, and every row has ONE button
//     for what can be done next (Send · Withdraw · Ask to change · Send change …)
//     instead of the old "Submit for Approval" / "Request Edit" tick columns
//   • grouped headings (Party · Fabric · Shade · Greige · Finish & Packing);
//     Party (= the unit) and Sales person are filled automatically and hidden —
//     "Columns" shows them (and Qty Mtr) again
//   • pick lists while typing (Customer Master + what this sheet used before),
//     Lab No from the Lab for that customer, "Copy row down" (Ctrl+D)
//   • a check before sending (required fields, same challan twice)
// The rules for what may change stay on the server (/api/sheet-rows): this page
// sends the same status moves as before.
import { useEffect, useState, useRef, useCallback, useMemo } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ColumnFilterMenu, ColFilter, passes, isActive, cellText } from '@/components/ColumnFilterMenu'
import OrderBatchesPanel from '@/components/OrderBatchesPanel'
import { SHEET_ALL_KEYS, createBlankRow, getCellValue, setCellValueInRow, isRowLocked } from './utils'

// ── columns ────────────────────────────────────────────────────────────────
type Pick = 'customer' | 'article' | 'finish' | 'packing' | 'sales' | 'colour' | 'party' | 'lab'
interface ColDef { key: string; label: string; group: string; w: number; num?: boolean; ro?: boolean; virtual?: boolean; optional?: boolean; pick?: Pick }
const COLS: ColDef[] = [
  { key: 'party',         label: 'Party',         group: 'Party',            w: 110, optional: true, pick: 'party' },
  { key: 'subParty',      label: 'Sub Party',     group: 'Party',            w: 210, pick: 'customer' },
  { key: 'salesPerson',   label: 'Sales person',  group: 'Party',            w: 130, optional: true, pick: 'sales' },
  { key: 'article',       label: 'Article',       group: 'Fabric',           w: 165, pick: 'article' },
  { key: 'blend',         label: 'Blend',         group: 'Fabric',           w: 66 },
  { key: 'width',         label: 'Width',         group: 'Fabric',           w: 64, num: true },
  { key: 'gsm',           label: 'GSM',           group: 'Fabric',           w: 64, num: true },
  { key: 'color',         label: 'Colour',        group: 'Shade',            w: 150, pick: 'colour' },
  { key: 'labNo',         label: 'Lab No',        group: 'Shade',            w: 130, pick: 'lab' },
  { key: 'lotNo',         label: 'Lot No',        group: 'Greige',           w: 130 },
  { key: 'challanNo',     label: 'Challan No',    group: 'Greige',           w: 140 },
  { key: 'qtyKg',         label: 'Qty (kg)',      group: 'Greige',           w: 82, num: true },
  { key: 'qtyMtr',        label: 'Qty (Mtr)',     group: 'Greige',           w: 82, num: true, optional: true },
  { key: 'noOfTa',        label: 'Taka',          group: 'Greige',           w: 60, num: true },
  { key: 'typeOfFinish',  label: 'Finish',        group: 'Finish & Packing', w: 160, pick: 'finish' },
  { key: 'typeOfPacking', label: 'Packing',       group: 'Finish & Packing', w: 100, pick: 'packing' },
  { key: 'remarks',       label: 'Remarks',       group: 'Remarks',          w: 180 },
  // from the order (read live): Delivery date = its Final Dispatch date · Hold reason when it is on hold
  { key: '_delivery',     label: 'Delivery date', group: 'Order',            w: 120, virtual: true },
  { key: '_hold',         label: 'Hold reason',   group: 'Order',            w: 170, virtual: true },
]
// Orders tab: the order's main details + where it is in the factory
const ORDER_KEYS = ['subParty', 'article', 'color', 'labNo', 'lotNo', 'challanNo', 'qtyKg', 'noOfTa']
const ORDER_EXTRA: ColDef[] = [
  { key: '_where',    label: 'Where it is',      group: 'Factory', w: 190, virtual: true },
  { key: '_route',    label: 'Route',            group: 'Factory', w: 250, virtual: true },
  { key: '_batches',  label: 'Batches',          group: 'Factory', w: 96,  virtual: true },
]
const DI = (key: string) => SHEET_ALL_KEYS.indexOf(key)      // data index (edit history uses it)
// Order Changes field → sheet column
const FIELD_KEY: Record<string, string> = { party: 'party', sub_party: 'subParty', sales_person: 'salesPerson', article: 'article', blend: 'blend',
  width: 'width', gsm: 'gsm', color: 'color', lab_no: 'labNo', lot_no: 'lotNo', challan_no: 'challanNo', qty_kg: 'qtyKg', qty_mtr: 'qtyMtr',
  no_of_taka: 'noOfTa', type_of_finish: 'typeOfFinish', type_of_packing: 'typeOfPacking', remarks: 'remarks', hold: '_hold', delivery: '_delivery' }
const showVal = (v: any, field?: string) => (v === null || v === undefined || String(v).trim() === '' ? '(empty)' : field === 'delivery' ? dmy(String(v)) : String(v))
const whoText = (c: any) => c.source === 'unit'
  ? `${c.changed_by || 'unit'} (unit)${c.approved_by ? ` · accepted by ${c.approved_by}` : ''}`
  : `${c.changed_by || 'office'} (office)`
const changeLine = (c: any) => `${fmtWhen(c.created_at)} · ${showVal(c.old_value, c.field)} → ${showVal(c.new_value, c.field)} · ${whoText(c)}`
const COPY_DOWN = ['party', 'subParty', 'salesPerson', 'article', 'blend', 'width', 'gsm', 'color', 'labNo', 'typeOfFinish', 'typeOfPacking', 'remarks']
const CONTENT = ['subParty', 'article', 'blend', 'width', 'gsm', 'color', 'labNo', 'lotNo', 'challanNo', 'qtyKg', 'qtyMtr', 'noOfTa', 'typeOfFinish', 'typeOfPacking', 'remarks']

type Tab = 'all' | 'draft' | 'sent' | 'orders' | 'returned'
const TABS: { k: Tab; label: string }[] = [
  { k: 'all', label: 'All' }, { k: 'draft', label: 'Drafts' }, { k: 'sent', label: 'Sent to office' },
  { k: 'orders', label: 'Orders' }, { k: 'returned', label: 'Returned' },
]
const statusOf = (r: any) => String(r?.approvalStatus || 'draft')
const inTab = (r: any, t: Tab) => {
  const s = statusOf(r)
  if (t === 'all') return true
  if (t === 'draft') return s === 'draft'
  if (t === 'sent') return s === 'pending' || s === 'approving' || s === 'edit-request'
  if (t === 'orders') return !!r.orderNumber
  return s === 'rejected'
}
const has = (v: any) => v !== null && v !== undefined && String(v).trim() !== ''
const isEmptyRow = (r: any) => !r.orderNumber && CONTENT.every(k => !has(r[k]))
const norm = (s: any) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const fmtWhen = (iso?: string) => {
  if (!iso) return ''
  const d = new Date(iso); if (isNaN(d.getTime())) return ''
  const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const today = new Date(); const y = new Date(Date.now() - 86400000)
  if (d.toDateString() === today.toDateString()) return `today ${t}`
  if (d.toDateString() === y.toDateString()) return `yesterday ${t}`
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${t}`
}
const dmy = (s?: string | null) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10).split('-').reverse().join('/') : s || '')
const WHERE: Record<string, string> = { new: 'Waiting to start', assigned: 'Waiting to start', splitting: 'Splitting into batches', 'in-process': 'In process', hold: 'On hold', done: 'Done', cancelled: '✕ Cancelled' }

/** what a row still needs before Send (same list as the server) */
function missingForSend(r: any): string[] {
  const pos = (v: any) => has(v) && !isNaN(Number(v)) && Number(v) > 0
  const m: string[] = []
  if (!has(r.subParty)) m.push('Sub Party')
  if (!has(r.article)) m.push('Article')
  if (!has(r.color) && !has(r.labNo)) m.push('Colour or Lab No')
  if (!has(r.lotNo)) m.push('Lot No')
  if (!has(r.challanNo)) m.push('Challan No')
  if (!pos(r.qtyKg)) m.push('Qty (kg)')
  if (!pos(r.noOfTa)) m.push('Taka')
  return m
}

interface CellRange { startRow: number; startCol: number; endRow: number; endCol: number }

// Every row carries a client key (_k) that never changes, so saves stay tied
// to the right row even after rows above it are deleted.
let keySeq = 0
const newKey = () => `n${Date.now().toString(36)}${(keySeq++).toString(36)}`
const keyOf  = (row: any): string => row?._k || row?.id || ''
const blankRow = () => ({ ...createBlankRow(), _k: newKey() })

// Status fields the party never changes by typing / undo
const STATUS_KEYS = ['id', '_k', 'approvalStatus', 'submitForApproval', 'requestEdit', 'editRequestedOn',
  'submittedOn', 'receivedAt', 'orderNumber', 'rejectionReason', 'holdReason', 'process', 'deliveryDate', 'currentStage']

// Put back the original values of an edited approved row
function restoreOriginals(row: any): any {
  let out = { ...row }
  for (const [ci, oldVal] of Object.entries(row.editHistory || {})) out = setCellValueInRow(out, Number(ci), oldVal)
  return out
}

export default function SheetPageContent() {
  const searchParams = useSearchParams()
  const sheetId = searchParams.get('id')

  const [sheet,      setSheet]      = useState<any>(null)
  const [rows,       setRows]       = useState<any[]>([])
  const [orderInfo,  setOrderInfo]  = useState<Record<string, any>>({})
  const [changes,    setChanges]    = useState<Record<string, any[]>>({})    // Order Changes per order number
  const [chgModal,   setChgModal]   = useState<string | null>(null)
  const [notFound,   setNotFound]   = useState(false)
  const [tab,        setTab]        = useState<Tab>('all')
  const [search,     setSearch]     = useState('')
  const [picked,     setPicked]     = useState<Set<string>>(new Set())   // row keys ticked for "Send selected"
  const [saveStatus, setSaveStatus] = useState('Saved')
  const [toast,      setToast]      = useState('')
  const [selectedCell,  setSelectedCell]  = useState<{ row: number; col: number } | null>(null)   // display row · column position
  const [selectedRange, setSelectedRange] = useState<CellRange | null>(null)
  const [anchorCell,    setAnchorCell]    = useState<{ row: number; col: number } | null>(null)
  const [editingCell,   setEditingCell]   = useState<{ row: number; col: number } | null>(null)
  const [editValue,     setEditValue]     = useState('')
  const [isSelecting,   setIsSelecting]   = useState(false)
  const [selectionStart, setSelectionStart] = useState<{ row: number; col: number } | null>(null)
  const [undoStack, setUndoStack] = useState<any[]>([])
  const [redoStack, setRedoStack] = useState<any[]>([])
  const [copiedData, setCopiedData] = useState<any[][]>([])
  const [wrapText,   setWrapText]   = useState(true)            // long text wraps inside the cell (follows the column width)
  const [showFilter, setShowFilter] = useState(false)
  const [colFilters, setColFilters] = useState<Record<string, ColFilter | undefined>>({})
  const [sortBy,     setSortBy]     = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null)
  const [menuCol,    setMenuCol]    = useState<{ key: string; label: string; left: number; top: number } | null>(null)
  const [batchOrder, setBatchOrder] = useState<string | null>(null)
  const [shownOpt,   setShownOpt]   = useState<string[]>([])            // optional columns turned on
  const [colsOpen,   setColsOpen]   = useState(false)
  const [widths,     setWidths]     = useState<Record<string, number>>({})
  const resizeRef = useRef<{ key: string; startX: number; startW: number } | null>(null)
  const [customers,  setCustomers]  = useState<string[]>([])            // Customer Master (own units' sheets only)
  const [labFor,     setLabFor]     = useState<Record<string, any[] | 'loading'>>({})
  const [labPop,     setLabPop]     = useState<{ left: number; top: number; up: boolean } | null>(null)
  const [cellBox,    setCellBox]    = useState<{ left: number; top: number; bottom: number; width: number } | null>(null)   // the cell being typed in (suggestions open under it)
  const [sugIdx,     setSugIdx]     = useState(-1)
  const [sugOff,     setSugOff]     = useState(false)                   // Esc closed the suggestions
  const [sendModal,  setSendModal]  = useState<string[] | null>(null)   // row keys to send
  const [salesDefault, setSalesDefault] = useState('')

  const inputRef     = useRef<HTMLInputElement>(null)
  const gridRef      = useRef<HTMLDivElement>(null)
  const saveTimerRef = useRef<Record<string, NodeJS.Timeout>>({})
  const idsRef       = useRef<Record<string, string>>({})          // _k → database id once inserted
  const latestRef    = useRef<Record<string, any>>({})             // _k → newest row data to save
  const inflightRef  = useRef<Record<string, Promise<void> | undefined>>({})
  const deletedRef   = useRef<Set<string>>(new Set())
  const insertChainRef = useRef<Promise<void>>(Promise.resolve())
  const conflictShown = useRef(false)
  const lsKey = (k: string) => `dyeflow_sheet_${k}_${sheetId || 'x'}`
  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3500) }

  // ── Load ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!sheetId) { setNotFound(true); return }
    const load = async () => {
      try {
        const [sheetRes, rowsRes] = await Promise.all([
          fetch(`/api/order-sheets?id=${sheetId}`, { cache: 'no-store' }).then(r => r.json()),
          fetch(`/api/sheet-rows?sheet_id=${sheetId}`, { cache: 'no-store' }).then(r => r.json()),
        ])
        if (sheetRes.ok === false && /access/i.test(sheetRes.error || '')) { setSheet({ __accessDenied: true }); return }
        if (!sheetRes.ok || !sheetRes.data) { setNotFound(true); return }
        setSheet(sheetRes.data)
        let list: any[] = rowsRes.ok ? rowsRes.data || [] : []
        // Old sheet saved as one blob → copied once into rows (office opens it)
        if (list.length === 0 && sheetRes.data.rows?.length) {
          const old = sheetRes.data.rows.map((r: any, i: number) => ({ ...r, rowIndex: i, id: undefined }))
          await fetch('/api/sheet-rows', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'bulk_upsert', sheet_id: sheetId, rows: old }) })
          const fresh = await fetch(`/api/sheet-rows?sheet_id=${sheetId}`, { cache: 'no-store' }).then(r => r.json())
          if (fresh.ok) { list = fresh.data || []; rowsRes.batchCounts = fresh.batchCounts; rowsRes.orderInfo = fresh.orderInfo }
        }
        const counts = rowsRes.batchCounts || {}
        list = list.map((r: any) => ({ ...r, _k: r.id || newKey(), batches: r.orderNumber ? (counts[String(r.orderNumber).trim()] || '') : '' }))
        // empty draft rows are not kept (the old sheet saved every blank row)
        const empty = list.filter(r => statusOf(r) === 'draft' && isEmptyRow(r) && r.id)
        list = list.filter(r => !empty.includes(r))
        setRows(list)
        setOrderInfo(rowsRes.orderInfo || {})
        setChanges(rowsRes.changes || {})
        ;(async () => { for (const r of empty) await fetch('/api/sheet-rows', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete_row', id: r.id }) }).catch(() => {}) })()
        // defaults for new rows: party = the sheet's unit, sales person = last used (or what the user set)
        let sp = ''
        try { sp = localStorage.getItem(`dyeflow_sheet_sales_${sheetId}`) || '' } catch {}
        if (!sp) sp = [...list].reverse().find(r => has(r.salesPerson))?.salesPerson || ''
        setSalesDefault(sp)
        fetch(`/api/sheet-rows?sheet_id=${sheetId}&lists=1`, { cache: 'no-store' }).then(r => r.json())
          .then(j => { if (j.ok) setCustomers(j.customers || []) }).catch(() => {})
      } catch { setNotFound(true) }
    }
    load()
  }, [sheetId])

  useEffect(() => {
    try {
      const c = JSON.parse(localStorage.getItem(lsKey('cols')) || 'null'); if (Array.isArray(c)) setShownOpt(c)
      const w = JSON.parse(localStorage.getItem(lsKey('w')) || 'null'); if (w && typeof w === 'object') setWidths(w)
      setWrapText(localStorage.getItem(lsKey('wrap')) !== '0')
    } catch {}
  }, [sheetId])   // eslint-disable-line react-hooks/exhaustive-deps

  const partyDefault = String(sheet?.assigned_to || '').trim() || [...rows].reverse().find(r => has(r.party))?.party || ''

  // ── Save ONE row — debounced per row key ──────────────────────────────────
  const flushRow = useCallback(async (k: string) => {
    delete saveTimerRef.current[k]
    if (inflightRef.current[k]) { try { await inflightRef.current[k] } catch {} }
    const row = latestRef.current[k]
    if (!row || deletedRef.current.has(k) || !sheetId) return
    const id = idsRef.current[k] || row.id
    const after = id ? Promise.resolve() : insertChainRef.current
    const job = (async () => {
      try { await after } catch {}
      try {
        const { batches: _b, _k, ...clean } = row
        const res  = await fetch('/api/sheet-rows', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'upsert_row', from: 'sheet', sheet_id: sheetId, row: { ...clean, id } }) })
        const data = await res.json()
        if (data.ok && data.id && data.id !== id) {
          idsRef.current[k] = data.id
          setRows(prev => prev.map(r => keyOf(r) === k ? { ...r, id: data.id } : r))
        }
        if (!data.ok && res.status === 400) {
          // the server refused a Send (something missing) → the row goes back to draft
          setRows(prev => prev.map(r => keyOf(r) === k && statusOf(r) === 'pending' ? { ...r, approvalStatus: 'draft', submitForApproval: false, submittedOn: '' } : r))
          alert(data.error || 'Not sent')
        }
        if (!data.ok && res.status === 409 && !conflictShown.current) {
          conflictShown.current = true
          alert(data.error || 'This sheet was changed by the office — please reload.')
        }
        setSaveStatus(data.ok ? 'Saved' : res.status === 409 ? 'Reload needed ⚠' : 'Save failed ⚠')
      } catch { setSaveStatus('Save failed ⚠') }
    })()
    inflightRef.current[k] = job
    if (!id) insertChainRef.current = job
    try { await job } finally { if (inflightRef.current[k] === job) delete inflightRef.current[k] }
  }, [sheetId])

  const saveRow = useCallback((rowData: any) => {
    if (!sheetId || !rowData) return
    const k = keyOf(rowData); if (!k) return
    // a new row is saved only once something is typed in it
    if (!rowData.id && !idsRef.current[k] && isEmptyRow(rowData)) return
    latestRef.current[k] = rowData
    if (saveTimerRef.current[k]) clearTimeout(saveTimerRef.current[k])
    setSaveStatus('Saving…')
    saveTimerRef.current[k] = setTimeout(() => { flushRow(k) }, 500)
  }, [sheetId, flushRow])

  // ── what is on screen ────────────────────────────────────────────────────
  const cols: ColDef[] = useMemo(() => tab === 'orders'
    ? [...ORDER_KEYS.map(k => COLS.find(c => c.key === k)!), ...ORDER_EXTRA, ...COLS.filter(c => c.key === '_delivery' || c.key === '_hold')]
    : COLS.filter(c => !c.optional || shownOpt.includes(c.key)), [tab, shownOpt])
  const W = (c: ColDef) => widths[c.key] || c.w

  const valueOf = useCallback((row: any, c: ColDef): any => {
    if (!c.virtual) return row[c.key] ?? ''
    const o = orderInfo[String(row.orderNumber || '').trim()]
    if (!o) return ''
    if (c.key === '_where') return (WHERE[o.status] || o.status || '') + (o.at?.length ? ` · at ${o.at.join(', ')}` : '')
    if (c.key === '_route') return (o.route || []).join(' › ')
    if (c.key === '_batches') return row.batches || ''
    if (c.key === '_delivery') return dmy(o.delivery)
    if (c.key === '_hold') return o.hold ? (o.holdReason || 'On hold') : ''
    return ''
  }, [orderInfo])

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, draft: 0, sent: 0, orders: 0, returned: 0 }
    for (const r of rows) { if (isEmptyRow(r)) continue; for (const t of TABS) if (inTab(r, t.k)) c[t.k]++ }
    return c
  }, [rows])

  const activeFilters = Object.entries(colFilters).filter(([, f]) => isActive(f)).map(([k]) => k)
  const vis: [any, number][] = useMemo(() => {
    let list = rows.map((r, ri) => [r, ri] as [any, number]).filter(([r]) => inTab(r, tab) || (isEmptyRow(r) && (tab === 'all' || tab === 'draft')))
    const q = search.trim().toLowerCase()
    if (q) list = list.filter(([r]) => [...COLS.map(c => r[c.key]), r.orderNumber].some(v => String(v ?? '').toLowerCase().includes(q)))
    if (showFilter && activeFilters.length) list = list.filter(([r]) => activeFilters.every(k => {
      const c = [...COLS, ...ORDER_EXTRA].find(x => x.key === k); return c ? passes(colFilters[k], valueOf(r, c)) : true }))
    if (showFilter && sortBy) {
      const c = [...COLS, ...ORDER_EXTRA].find(x => x.key === sortBy.key)
      if (c) list = [...list].sort((x, y) => {
        const a = cellText(valueOf(x[0], c)), b = cellText(valueOf(y[0], c))
        if (a === '' && b !== '') return 1; if (b === '' && a !== '') return -1
        const na = Number(a), nb = Number(b)
        const d = a !== '' && b !== '' && !isNaN(na) && !isNaN(nb) ? na - nb : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
        return sortBy.dir === 'asc' ? d : -d
      })
    }
    return list
  }, [rows, tab, search, showFilter, activeFilters.join('|'), colFilters, sortBy, valueOf])   // eslint-disable-line react-hooks/exhaustive-deps

  // known names (for the pick lists and the "new name" warning)
  const lists = useMemo(() => {
    const vals = (k: string) => [...new Set(rows.map(r => String(r[k] ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
    return {
      customer: [...new Set([...vals('subParty'), ...customers])].sort((a, b) => a.localeCompare(b)),
      article: vals('article'), finish: vals('typeOfFinish'), packing: vals('typeOfPacking'), sales: vals('salesPerson'),
      colour: vals('color'), party: vals('party'), lab: [] as string[],
    }
  }, [rows, customers])
  const master = useMemo(() => new Set(customers.map(norm)), [customers])

  // a cell's warning (only on rows that can still be changed)
  const warnOf = (row: any, ri: number, c: ColDef): string => {
    if (c.virtual || c.ro || isRowLocked(row)) return ''
    const v = String(row[c.key] ?? '').trim(); if (!v) return ''
    const usedElsewhere = (k: string) => rows.some((r, i) => i !== ri && norm(r[k]) === norm(v))
    if (c.key === 'subParty' && !master.has(norm(v)) && !usedElsewhere('subParty')) {
      const nv = norm(v)
      const guess = nv.length >= 2 ? lists.customer.find(n => norm(n) !== nv && norm(n).startsWith(nv)) : undefined
      return guess ? `new name — ${guess}?` : (customers.length ? 'not in Customer Master' : '')
    }
    if (c.key === 'article' && rows.length >= 3 && !usedElsewhere('article')) {
      const nv = norm(v)
      const guess = lists.article.find(n => norm(n) !== nv && (norm(n).includes(nv) || nv.includes(norm(n))) && Math.min(nv.length, norm(n).length) >= 3)
      return guess ? `new article — ${guess}?` : ''
    }
    if (c.key === 'challanNo') {
      const j = rows.findIndex((r, i) => i !== ri && norm(r.challanNo) === norm(v) && !isEmptyRow(r))
      if (j >= 0) return `same challan as row ${j + 1}`
    }
    if (c.num && isNaN(Number(v))) return 'not a number'
    return ''
  }

  // Order Changes → per sheet column (for the cell colours: 1 · 2 · 3+ changes)
  const cellChanges = (row: any): Record<string, any[]> => {
    const list = changes[String(row.orderNumber || '').trim()]; if (!list?.length) return {}
    const out: Record<string, any[]> = {}
    for (const c of list) { const k = FIELD_KEY[c.field]; if (k) (out[k] = out[k] || []).push(c) }
    return out
  }

  // ── undo / write helpers ─────────────────────────────────────────────────
  const addUndo = useCallback(() => { setUndoStack(p => [...p.slice(-19), rows]); setRedoStack([]) }, [rows])
  const applySnapshot = (snap: any[]) => {
    const cur: Record<string, any> = {}
    rows.forEach(r => { cur[keyOf(r)] = r })
    const next: any[] = []; const changed: any[] = []
    for (const old of snap) {
      const k = keyOf(old); const now = cur[k]
      if (!now) continue
      if (old === now || isRowLocked(now)) { next.push(now); continue }
      const merged: any = { ...old }
      for (const key of STATUS_KEYS) merged[key] = now[key]
      merged.id = idsRef.current[k] || now.id
      merged.batches = now.batches
      merged.editHistory = now.requestEdit ? { ...(old.editHistory || {}), ...(now.editHistory || {}) } : (now.editHistory || {})
      next.push(merged); changed.push(merged)
    }
    const inSnap = new Set(snap.map(keyOf))
    rows.forEach(r => { if (!inSnap.has(keyOf(r))) next.push(r) })
    setRows(next); changed.forEach(r => saveRow(r))
  }
  const handleUndo = () => { if (!undoStack.length) return; setRedoStack(p => [...p, rows]); setUndoStack(p => p.slice(0, -1)); applySnapshot(undoStack[undoStack.length - 1]) }
  const handleRedo = () => { if (!redoStack.length) return; setUndoStack(p => [...p, rows]); setRedoStack(p => p.slice(0, -1)); applySnapshot(redoStack[redoStack.length - 1]) }

  const canWrite = (row: any, c: ColDef | undefined) => !!row && !!c && !c.ro && !c.virtual && !isRowLocked(row)
  // write one value the way typing does: edit history for order rows, the
  // automatic fields (party / sales person) and article → blend/width/gsm
  const writeValue = (row: any, c: ColDef, value: any, all: any[]) => {
    const di = DI(c.key)
    const oldVal = getCellValue(row, di)
    if (String(oldVal ?? '') === String(value ?? '')) return row
    let out: any = { ...setCellValueInRow(row, di, value) }
    if (row.requestEdit) {
      const h = { ...(row.editHistory || {}) }; if (!(String(di) in h)) h[String(di)] = oldVal; out.editHistory = h
    }
    if (!row.orderNumber) {
      if (!has(out.party) && partyDefault) out.party = partyDefault
      if (!has(out.salesPerson) && salesDefault) out.salesPerson = salesDefault
      if (c.key === 'article' && has(value)) {
        const prev = [...all].reverse().find(r => keyOf(r) !== keyOf(row) && norm(r.article) === norm(value))
        if (prev) for (const k of ['blend', 'width', 'gsm']) if (!has(out[k]) && has(prev[k])) out[k] = prev[k]
      }
    }
    return out
  }

  // ── row actions (the same status moves the server always allowed) ────────
  const patchRow = (k: string, fn: (r: any) => any) => {
    let changed: any = null
    setRows(prev => prev.map(r => { if (keyOf(r) !== k) return r; changed = fn(r); return changed }))
    setTimeout(() => { if (changed) saveRow(changed) }, 0)
  }
  const doSend = (keys: string[]) => {
    const now = new Date().toISOString()
    setRows(prev => {
      const next = prev.map(r => keys.includes(keyOf(r)) && ['draft', 'rejected'].includes(statusOf(r)) && !missingForSend(r).length
        ? { ...r, party: r.party || partyDefault, salesPerson: r.salesPerson || salesDefault, submitForApproval: true, requestEdit: false,
            approvalStatus: 'pending', rejectionReason: '', submittedOn: now, receivedAt: now } : r)
      setTimeout(() => next.forEach(r => { if (keys.includes(keyOf(r)) && statusOf(r) === 'pending') saveRow(r) }), 0)
      return next
    })
    setPicked(new Set()); setSendModal(null)
    showToast(`➤ ${keys.length} row${keys.length > 1 ? 's' : ''} sent to the office`)
  }
  const withdraw = (r: any) => patchRow(keyOf(r), x => ({ ...x, submitForApproval: false, approvalStatus: 'draft', submittedOn: '', receivedAt: '' }))
  const askChange = (r: any) => patchRow(keyOf(r), x => ({ ...x, requestEdit: true, editHistory: x.editHistory || {}, editRequestedOn: x.editRequestedOn || new Date().toISOString() }))
  const cancelChange = (r: any) => patchRow(keyOf(r), x => ({ ...restoreOriginals(x), requestEdit: false, editHistory: {}, editRequestedOn: '' }))
  const sendChange = (r: any) => {
    if (!Object.keys(r.editHistory || {}).length) { alert('Nothing was changed yet — change the cells first, then Send change.'); return }
    const now = new Date().toISOString()
    patchRow(keyOf(r), x => ({ ...x, submitForApproval: true, requestEdit: false, approvalStatus: 'edit-request', submittedOn: now, receivedAt: now }))
    showToast(`➤ Change on ${r.orderNumber} sent to the office`)
  }
  const withdrawChange = (r: any) => patchRow(keyOf(r), x => ({ ...restoreOriginals(x), submitForApproval: false, requestEdit: false,
    approvalStatus: 'approved', editHistory: {}, editRequestedOn: '', submittedOn: '', receivedAt: '' }))

  const deleteRowByKey = async (k: string) => {
    const row = rows.find(r => keyOf(r) === k); if (!row) return
    const st = statusOf(row)
    if (row.orderNumber || (st !== 'draft' && st !== 'rejected')) { alert(`This row is "${st}"${row.orderNumber ? ` (order ${row.orderNumber})` : ''} and can't be deleted here — ask the office.`); return }
    if (!isEmptyRow(row) && !confirm(`Delete row ${rows.indexOf(row) + 1}?`)) return
    if (saveTimerRef.current[k]) { clearTimeout(saveTimerRef.current[k]); delete saveTimerRef.current[k] }
    deletedRef.current.add(k)
    if (inflightRef.current[k]) { try { await inflightRef.current[k] } catch {} }
    const id = idsRef.current[k] || row.id
    if (id) {
      const res = await fetch('/api/sheet-rows', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete_row', id }) })
        .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!res.ok) { deletedRef.current.delete(k); alert(res.error || 'Could not delete the row'); return }
    }
    setUndoStack([]); setRedoStack([])
    setRows(prev => prev.filter(r => keyOf(r) !== k)); setSelectedCell(null); setSelectedRange(null)
  }

  const canAddRows = tab === 'all' || tab === 'draft'
  const addRow = () => {
    if (!canAddRows) setTab('all')
    const r = blankRow(); const next = [...rows, r]
    addUndo(); setRows(next)
    setTimeout(() => { const col = cols.findIndex(c => c.key === 'subParty'); focusRowKey(r._k, col < 0 ? 0 : col, true) }, 30)
  }
  // Copy row down: customer, fabric, shade, finish copied — lot, challan, qty, taka left empty
  const copyDown = () => {
    if (!selectedCell || !vis[selectedCell.row]) { alert('Click a cell of the row to copy first.'); return }
    const src = vis[selectedCell.row][0]
    const r: any = blankRow()
    for (const k of COPY_DOWN) r[k] = src[k] ?? ''
    if (!has(r.party)) r.party = partyDefault
    if (!has(r.salesPerson)) r.salesPerson = salesDefault
    if (!canAddRows) setTab('all')
    addUndo(); setRows(prev => [...prev, r]); saveRow(r)
    setTimeout(() => { const col = cols.findIndex(c => c.key === 'lotNo'); focusRowKey(r._k, col < 0 ? 0 : col, true) }, 30)
    showToast(`⧉ Row ${rows.indexOf(src) + 1} copied — fill in Lot, Challan, Qty and Taka`)
  }
  const focusRowKey = (k: string, col: number, edit: boolean) => {
    // the row is rendered on the next paint
    setTimeout(() => {
      const el = gridRef.current?.querySelector(`tr[data-k="${k}"]`) as HTMLElement | null
      const idx = el ? Number(el.dataset.i) : -1
      if (idx < 0) return
      setSelectedCell({ row: idx, col }); setSelectedRange(null); setAnchorCell(null)
      el?.scrollIntoView({ block: 'nearest' })
      if (edit) { setEditingCell({ row: idx, col }); setEditValue('') }
    }, 0)
  }

  // ── selection helpers (display row · column position) ────────────────────
  const rowAt = (r: number) => vis[r]?.[0]
  const scrollCellIntoView = (r: number, c: number) => {
    const g = gridRef.current; if (!g) return
    const el = g.querySelector(`tbody tr:nth-child(${r + 1}) td[data-c="${c}"]`) as HTMLElement | null
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  const extendSel = (nr: number, nc: number) => { const a = anchorCell || selectedCell; if (!a) return; if (!anchorCell) setAnchorCell(a); setSelectedRange({ startRow: Math.min(a.row, nr), startCol: Math.min(a.col, nc), endRow: Math.max(a.row, nr), endCol: Math.max(a.col, nc) }); setSelectedCell({ row: nr, col: nc }) }
  const rangeCells = (): [number, number][] => {
    const out: [number, number][] = []
    if (selectedRange) { for (let r = selectedRange.startRow; r <= selectedRange.endRow; r++) for (let c = selectedRange.startCol; c <= selectedRange.endCol; c++) out.push([r, c]) }
    else if (selectedCell) out.push([selectedCell.row, selectedCell.col])
    return out
  }
  const writeMany = (cells: [number, number][], valueAt: (r: number, c: number) => any) => {
    const next = [...rows]; const ch = new Set<number>(); let skipped = 0
    for (const [r, c] of cells) {
      const ri = vis[r]?.[1]; const col = cols[c]; if (ri === undefined || !col) continue
      if (!canWrite(next[ri], col)) { if (!col.virtual && !col.ro) skipped++; continue }
      const before = next[ri]; next[ri] = writeValue(next[ri], col, valueAt(r, c), next); if (next[ri] !== before) ch.add(ri)
    }
    if (ch.size) { addUndo(); setRows(next); ch.forEach(i => saveRow(next[i])) }
    return skipped
  }
  const handleCopy = () => {
    const cells = rangeCells(); if (!cells.length) return
    const rs = [...new Set(cells.map(x => x[0]))], cs = [...new Set(cells.map(x => x[1]))]
    const d = rs.map(r => cs.map(c => { const row = rowAt(r); const col = cols[c]; return row && col ? valueOf(row, col) : '' }))
    setCopiedData(d); navigator.clipboard?.writeText(d.map(r => r.join('\t')).join('\n')).catch(() => {})
  }
  const handleCut = () => { handleCopy(); writeMany(rangeCells(), () => '') }
  const handlePaste = async () => {
    if (!selectedCell) return
    let data: any[][] = copiedData
    try { const t = (await navigator.clipboard.readText()).replace(/\r/g, '').replace(/\n+$/, ''); if (t) data = t.split('\n').map(r => r.split('\t')) } catch {}
    if (!data.length) return
    const next = [...rows]; const ch = new Set<number>(); let skipped = 0
    const view = [...vis]
    for (let i = 0; i < data.length; i++) {
      let entry = view[selectedCell.row + i]
      if (!entry) {
        if (!canAddRows) break
        const r = blankRow(); next.push(r); entry = [r, next.length - 1]; view.push(entry)
      }
      const ri = entry[1]
      for (let j = 0; j < data[i].length; j++) {
        const col = cols[selectedCell.col + j]; if (!col) break
        if (!canWrite(next[ri], col)) { if (!col.virtual && !col.ro) skipped++; continue }
        const before = next[ri]; next[ri] = writeValue(next[ri], col, data[i][j], next); if (next[ri] !== before) ch.add(ri)
      }
    }
    while (next.length > rows.length && !ch.has(next.length - 1)) next.pop()
    if (ch.size) { addUndo(); setRows(next); ch.forEach(i => saveRow(next[i])) }
    if (skipped) alert(`${skipped} cell(s) were not pasted — those rows are sent or already orders. Use "Ask to change" on an order to change it.`)
  }

  // ── editing ──────────────────────────────────────────────────────────────
  const startEdit = (r: number, c: number, initial?: string) => {
    const row = rowAt(r); const col = cols[c]; if (!row || !col) return
    if (col.virtual || col.ro) return
    if (isRowLocked(row)) {
      const st = statusOf(row)
      showToast(row.orderNumber && st !== 'edit-request' ? `${row.orderNumber} is an order — use "Ask to change" first` : 'This row is with the office — Withdraw it to change it')
      return
    }
    setEditingCell({ row: r, col: c }); setEditValue(initial ?? String(valueOf(row, col) ?? ''))
  }
  const commitEdit = (value = editValue): any[] => {
    if (!editingCell) return rows
    const entry = vis[editingCell.row]; const col = cols[editingCell.col]
    setEditingCell(null); setLabPop(null)
    if (!entry || !col) return rows
    const ri = entry[1]; const row = rows[ri]
    const next = [...rows]; next[ri] = writeValue(row, col, value, rows)
    if (next[ri] === row) return rows
    addUndo(); setRows(next); saveRow(next[ri]); return next
  }
  const onEditKey = (e: React.KeyboardEvent) => {
    if (!editingCell) return
    const { row: r, col: c } = editingCell
    if (sugs.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault(); setSugIdx(i => e.key === 'ArrowDown' ? Math.min(sugs.length - 1, i + 1) : Math.max(-1, i - 1)); return
    }
    if (sugs.length && e.key === 'Escape') { e.preventDefault(); setSugOff(true); setSugIdx(-1); return }
    const chosen = sugs.length && sugIdx >= 0 ? sugs[sugIdx] : editValue
    if (e.key === 'Enter') {
      e.preventDefault(); commitEdit(chosen)
      if (r + 1 < vis.length) { setSelectedCell({ row: r + 1, col: c }); scrollCellIntoView(r + 1, c) }
      else if (canAddRows) { const nr = blankRow(); setRows(prev => [...prev, nr]); focusRowKey(nr._k, c, false) }
    } else if (e.key === 'Escape') { setEditingCell(null); setLabPop(null) }
    else if (e.key === 'Tab') {
      e.preventDefault()
      const cur = commitEdit(chosen)
      const nc = e.shiftKey ? c - 1 : c + 1
      if (nc >= 0 && nc < cols.length) {
        setSelectedCell({ row: r, col: nc }); scrollCellIntoView(r, nc)
        // the next cell starts from the row as it is NOW (the value just typed
        // may have filled it — e.g. Article fills Blend / Width / GSM)
        const ri = vis[r]?.[1]; const row = ri === undefined ? null : cur[ri]; const col = cols[nc]
        if (row && col && !col.virtual && !col.ro && !isRowLocked(row)) { setEditingCell({ row: r, col: nc }); setEditValue(String(valueOf(row, col) ?? '')) }
      }
    }
  }
  useEffect(() => { if (editingCell && inputRef.current) { inputRef.current.focus(); const v = inputRef.current.value; inputRef.current.setSelectionRange(v.length, v.length) } }, [editingCell])

  // Lab No picker: that customer's lab dips from the Lab
  const loadLab = useCallback((customer: string) => {
    const k = norm(customer); if (k.length < 3 || labFor[k]) return
    setLabFor(p => ({ ...p, [k]: 'loading' }))
    fetch(`/api/sheet-rows?sheet_id=${sheetId}&lab_party=${encodeURIComponent(customer)}`, { cache: 'no-store' }).then(r => r.json())
      .then(j => setLabFor(p => ({ ...p, [k]: j.ok ? j.data || [] : [] }))).catch(() => setLabFor(p => ({ ...p, [k]: [] })))
  }, [sheetId, labFor])
  useEffect(() => {
    setSugIdx(-1); setSugOff(false)
    if (!editingCell) { setCellBox(null); return }
    const cell = gridRef.current?.querySelector(`tbody tr:nth-child(${editingCell.row + 1}) td[data-c="${editingCell.col}"]`) as HTMLElement | null
    if (cell) { const b = cell.getBoundingClientRect(); setCellBox({ left: b.left, top: b.top, bottom: b.bottom, width: b.width }) }
    const col = cols[editingCell.col]; const row = rowAt(editingCell.row)
    if (col?.pick !== 'lab' || !row) { setLabPop(null); return }
    loadLab(String(row.subParty || ''))
    const td = gridRef.current?.querySelector(`tbody tr:nth-child(${editingCell.row + 1}) td[data-c="${editingCell.col}"]`) as HTMLElement | null
    if (td) { const b = td.getBoundingClientRect(); const up = b.bottom + 330 > window.innerHeight; setLabPop({ left: Math.max(8, Math.min(b.left, window.innerWidth - 460)), top: up ? b.top - 6 : b.bottom + 4, up }) }
  }, [editingCell])   // eslint-disable-line react-hooks/exhaustive-deps
  // suggestions while typing (like a search box): shown only after something is
  // typed, names that START with the words first, then names that contain them
  const sugCol = editingCell ? cols[editingCell.col] : undefined
  const sugs: string[] = useMemo(() => {
    if (!editingCell || !sugCol?.pick || sugCol.pick === 'lab' || sugOff) return []
    const q = editValue.trim().toLowerCase(); if (!q) return []
    const words = q.split(/\s+/).filter(Boolean)
    const all: string[] = (lists as any)[sugCol.pick] || []
    const scored: [number, string][] = []
    for (const v of all) {
      const lv = v.toLowerCase(); if (lv === q) continue
      if (!words.every(w => lv.includes(w))) continue
      const score = lv.startsWith(q) ? 0 : lv.split(/[\s(.,/-]+/).some(t => t.startsWith(words[0])) ? 1 : 2
      scored.push([score, v])
    }
    return scored.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).slice(0, 8).map(x => x[1])
  }, [editingCell, sugCol, editValue, lists, sugOff])
  useEffect(() => { setSugIdx(-1) }, [editValue])
  const hiMatch = (v: string) => {
    const q = editValue.trim(); const i = v.toLowerCase().indexOf(q.toLowerCase())
    return i < 0 || !q ? <span>{v}</span> : <span>{v.slice(0, i)}<b>{v.slice(i, i + q.length)}</b>{v.slice(i + q.length)}</span>
  }

  const pickLab = (no: string, shade?: string) => {
    if (!editingCell) return
    const entry = vis[editingCell.row]; const col = cols[editingCell.col]
    setEditingCell(null); setLabPop(null)
    if (!entry || !col) return
    const ri = entry[1]; let r = writeValue(rows[ri], col, no, rows)
    const colourCol = COLS.find(c => c.key === 'color')!
    if (shade && !has(r.color)) r = writeValue(r, colourCol, shade, rows)
    const next = [...rows]; next[ri] = r; addUndo(); setRows(next); saveRow(r)
  }

  // ── keyboard ─────────────────────────────────────────────────────────────
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [])
  useEffect(() => {
    keyRef.current = (e: KeyboardEvent) => {
      if (editingCell || sendModal) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && e.key === 'z' && !e.shiftKey) { e.preventDefault(); handleUndo(); return }
      if (ctrl && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) { e.preventDefault(); handleRedo(); return }
      if (ctrl && e.key === 'c') { e.preventDefault(); handleCopy(); return }
      if (ctrl && e.key === 'x') { e.preventDefault(); handleCut(); return }
      if (ctrl && e.key === 'v') { e.preventDefault(); handlePaste(); return }
      if (ctrl && e.key === 'd') { e.preventDefault(); copyDown(); return }
      if (ctrl && e.key === 'f') { e.preventDefault(); (document.getElementById('sheet-search') as HTMLInputElement | null)?.focus(); return }
      if (!selectedCell) return
      const { row: r, col: c } = selectedCell
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); writeMany(rangeCells(), () => ''); return }
      if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startEdit(r, c); return }
      const move = (nr: number, nc: number) => { e.preventDefault(); if (e.shiftKey) extendSel(nr, nc); else { setSelectedCell({ row: nr, col: nc }); setSelectedRange(null); setAnchorCell(null) } scrollCellIntoView(nr, nc) }
      if (e.key === 'ArrowUp' && r > 0) return move(r - 1, c)
      if (e.key === 'ArrowDown' && r < vis.length - 1) return move(r + 1, c)
      if (e.key === 'ArrowLeft' && c > 0) return move(r, c - 1)
      if ((e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) && c < cols.length - 1) return move(r, c + 1)
      // typing starts editing the cell (like Excel)
      if (e.key.length === 1 && !ctrl && !e.altKey) { e.preventDefault(); startEdit(r, c, e.key) }
    }
  })

  // ── mouse ────────────────────────────────────────────────────────────────
  useEffect(() => {
    const mm = (e: MouseEvent) => {
      const z = resizeRef.current; if (!z) return
      const w = Math.max(44, z.startW + (e.clientX - z.startX))
      setWidths(p => (p[z.key] === w ? p : { ...p, [z.key]: w }))
    }
    const up = () => {
      setIsSelecting(false); setSelectionStart(null)
      if (resizeRef.current) {
        resizeRef.current = null; document.body.style.cursor = ''; document.body.style.userSelect = ''
        setWidths(p => { try { localStorage.setItem(lsKey('w'), JSON.stringify(p)) } catch {} return p })
      }
    }
    window.addEventListener('mousemove', mm); window.addEventListener('mouseup', up)
    return () => { window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', up) }
  }, [sheetId])   // eslint-disable-line react-hooks/exhaustive-deps
  const onCellDown = (r: number, c: number, e: React.MouseEvent) => {
    if (e.shiftKey && selectedCell) { extendSel(r, c); return }
    setIsSelecting(true); setSelectionStart({ row: r, col: c }); setSelectedCell({ row: r, col: c }); setSelectedRange(null); setAnchorCell(null)
  }
  const onCellEnter = (r: number, c: number) => {
    if (!isSelecting || !selectionStart) return
    setSelectedRange({ startRow: Math.min(selectionStart.row, r), startCol: Math.min(selectionStart.col, c), endRow: Math.max(selectionStart.row, r), endCol: Math.max(selectionStart.col, c) })
  }
  const inRange = (r: number, c: number) => !!selectedRange && r >= selectedRange.startRow && r <= selectedRange.endRow && c >= selectedRange.startCol && c <= selectedRange.endCol

  // ── misc ─────────────────────────────────────────────────────────────────
  const toggleOpt = (k: string) => setShownOpt(p => { const n = p.includes(k) ? p.filter(x => x !== k) : [...p, k]; try { localStorage.setItem(lsKey('cols'), JSON.stringify(n)) } catch {} return n })
  const toggleWrap = () => setWrapText(w => { try { localStorage.setItem(lsKey('wrap'), w ? '0' : '1') } catch {} return !w })
  const changeSales = () => {
    const v = window.prompt('Sales person for new rows:', salesDefault)
    if (v === null) return
    setSalesDefault(v.trim()); try { localStorage.setItem(`dyeflow_sheet_sales_${sheetId}`, v.trim()) } catch {}
  }
  const exportExcel = async () => {
    const XLSX = await import('xlsx')
    const out = vis.filter(([r]) => !isEmptyRow(r)).map(([r, ri]) => {
      const o: Record<string, any> = { '#': ri + 1, Status: statusText(r), Order: r.orderNumber || '' }
      for (const c of cols) o[c.label] = valueOf(r, c)
      return o
    })
    const ws = XLSX.utils.json_to_sheet(out); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Sheet')
    XLSX.writeFile(wb, `${String(sheet?.title || 'Order_Sheet').replace(/[^A-Za-z0-9]+/g, '_')}.xlsx`)
  }
  const pickable = (r: any) => ['draft', 'rejected'].includes(statusOf(r)) && !isEmptyRow(r)
  const pickedRows = rows.filter(r => picked.has(keyOf(r)) && pickable(r))

  const stats = (() => {
    const vals: number[] = []
    for (const [r, c] of rangeCells()) { const row = rowAt(r); const col = cols[c]; if (!row || !col) continue; const n = parseFloat(String(valueOf(row, col))); if (!isNaN(n)) vals.push(n) }
    const s = vals.reduce((a, b) => a + b, 0); return { sum: s, count: vals.length }
  })()

  if (!sheet && !notFound) return <div className="content"><div className="card"><div style={{ padding: 40, textAlign: 'center', color: 'var(--text-tertiary)' }}>Loading…</div></div></div>
  if (notFound || !sheet) return <div className="content"><div className="card"><div className="empty-state">Sheet not found. <Link href="/order-sheets">Go back</Link></div></div></div>
  if (sheet.__accessDenied) return <div className="content"><div className="card"><div style={{ textAlign: 'center', padding: '60px 20px' }}><div style={{ fontSize: 48, marginBottom: 16 }}>🔒</div><div style={{ fontSize: 18, fontWeight: 700 }}>Access Denied</div><Link href="/order-sheets"><button className="primary" style={{ marginTop: 16 }}>← Back</button></Link></div></div></div>

  // header groups (consecutive columns with the same group)
  const groups: { name: string; span: number; first: number }[] = []
  cols.forEach((c, i) => { const g = groups[groups.length - 1]; if (g && g.name === c.group) g.span++; else groups.push({ name: c.group, span: 1, first: i }) })
  const groupStart = new Set(groups.map(g => g.first))
  const tableW = 34 + 40 + 172 + cols.reduce((a, c) => a + W(c), 0) + 190
  const editRow = editingCell ? rowAt(editingCell.row) : null
  const labList = editRow ? labFor[norm(editRow.subParty)] : undefined

  return (
    <div className="content os" style={{ padding: '14px 20px' }}>
      {/* top bar: title · tabs · unit / sales person */}
      <div className="lab-top">
        <div className="lab-top-title"><span className="lab-ph-ico" style={{ fontSize: 16 }}>📋</span><h1>{sheet.title}</h1></div>
        <div className="lab-flow" style={{ gap: 4 }}>
          {TABS.map(t => (
            <button key={t.k} className={`lab-flow-step${tab === t.k ? ' cur' : ''}`} style={{ border: 0, cursor: 'pointer', background: tab === t.k ? undefined : 'transparent' }}
              onClick={() => { setTab(t.k); setSelectedCell(null); setSelectedRange(null); setEditingCell(null) }}>
              <span className="n">{counts[t.k]}</span><span className="t">{t.label}</span>
              {t.k === 'sent' && counts.sent > 0 && <span className="dot" style={{ background: '#f59e0b' }} />}
              {t.k === 'returned' && counts.returned > 0 && <span className="dot" />}
            </button>
          ))}
        </div>
        <div className="lab-top-actions" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
          {partyDefault && <span>Unit <b style={{ color: 'var(--text-primary)' }}>{partyDefault}</b></span>}
          <span>· Sales person <b style={{ color: 'var(--text-primary)' }}>{salesDefault || '—'}</b> <button className="lab-btn sm ghost" style={{ padding: '2px 5px' }} title="Sales person filled in new rows" onClick={changeSales}>✎</button></span>
          <Link href="/order-sheets" className="lab-btn sm">← Sheets</Link>
        </div>
      </div>

      {sheet.status === 'Closed' && (
        <div style={{ background: '#F1F5F9', border: '1px solid #CBD5E1', color: '#334155', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 12.5 }}>
          🔒 <b>This sheet is closed.</b> New rows can&apos;t be added or sent for approval. Edit requests on its orders still go. Ask the office to reopen it.
        </div>
      )}

      {/* toolbar */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
        <input id="sheet-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search customer, article, colour, lot, challan, order no…"
          style={{ width: 300, padding: '7px 10px', fontSize: 12.5, border: '1px solid var(--border-medium)', borderRadius: 7, background: 'var(--bg-primary)', color: 'var(--text-primary)' }} />
        {search && <button className="lab-btn sm ghost" onClick={() => setSearch('')}>✕</button>}
        <button className="lab-btn" onClick={() => setShowFilter(f => !f)} style={showFilter ? { background: 'var(--accent-light)', borderColor: 'var(--accent)' } : undefined}>⏷ Filter{activeFilters.length ? ` (${activeFilters.length})` : ''}</button>
        {showFilter && (activeFilters.length > 0 || sortBy) && <button className="lab-btn sm ghost" onClick={() => { setColFilters({}); setSortBy(null) }}>Clear filter</button>}
        <button className="lab-btn primary" onClick={addRow}>+ Add row</button>
        <button className="lab-btn" onClick={copyDown} title="Copies customer, fabric, shade and finish of the selected row into a new row — lot, challan, qty and taka stay empty">⧉ Copy row down <span style={{ fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 500 }}>Ctrl+D</span></button>
        <button className="lab-btn" disabled={!pickedRows.length} onClick={() => setSendModal(pickedRows.map(keyOf))}
          style={pickedRows.length ? { color: '#B45309', borderColor: '#F5C98A', background: '#FFF8EC' } : undefined}>➤ Send selected ({pickedRows.length})</button>
        <span style={{ width: 1, height: 22, background: 'var(--border-light)' }} />
        <button className="lab-btn sm ghost" onClick={handleUndo} disabled={!undoStack.length} title="Undo (Ctrl+Z)">↶ Undo</button>
        <button className="lab-btn sm ghost" onClick={handleRedo} disabled={!redoStack.length} title="Redo (Ctrl+Y)">↷ Redo</button>
        <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 600, color: saveStatus === 'Saved' ? 'var(--success)' : saveStatus.includes('⚠') ? 'var(--danger)' : '#D97706' }}>{saveStatus === 'Saved' ? 'Saved ✓' : saveStatus}</span>
        <div style={{ position: 'relative' }}>
          <button className="lab-btn" onClick={() => setColsOpen(o => !o)}>▦ Columns</button>
          {colsOpen && <div className="lab-menu" style={{ position: 'absolute', right: 0, top: 36, width: 230 }} onMouseLeave={() => setColsOpen(false)}>
            <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', padding: '4px 9px 6px' }}>Hidden columns — filled automatically or by the office</div>
            {COLS.filter(c => c.optional).map(c => (
              <label key={c.key} className="lab-menu-item" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={shownOpt.includes(c.key)} onChange={() => toggleOpt(c.key)} style={{ width: 'auto', margin: 0 }} />{c.label}
              </label>))}
            <div className="lab-menu-sep" />
            <label className="lab-menu-item" style={{ cursor: 'pointer' }}><input type="checkbox" checked={wrapText} onChange={toggleWrap} style={{ width: 'auto', margin: 0 }} />Wrap long text</label>
            <button className="lab-menu-item" onClick={() => { setWidths({}); try { localStorage.removeItem(lsKey('w')) } catch {} }}>Reset column widths</button>
          </div>}
        </div>
        <button className="lab-btn" onClick={exportExcel}>⬇ Excel</button>
      </div>

      {toast && <div style={{ position: 'fixed', top: 64, right: 20, zIndex: 1400, background: '#111827', color: '#fff', padding: '9px 14px', borderRadius: 8, fontSize: 13, fontWeight: 600, boxShadow: '0 8px 20px rgba(0,0,0,.2)' }}>{toast}</div>}

      {/* grid */}
      <div ref={gridRef} className="os-grid" style={{ maxHeight: 'calc(100vh - 230px)', overflow: 'auto', border: '1px solid var(--border-light)', borderRadius: 10, background: 'var(--bg-primary)', userSelect: 'none', boxShadow: '0 1px 3px rgba(16,24,40,.06)' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: tableW, fontSize: 12.5 }}>
          <colgroup>
            <col style={{ width: 34 }} /><col style={{ width: 40 }} /><col style={{ width: 172 }} />
            {cols.map(c => <col key={c.key} style={{ width: W(c) }} />)}
            <col style={{ width: 190 }} />
          </colgroup>
          <thead>
            <tr className="g">
              <th className="stk" style={{ left: 0 }} /><th className="stk" style={{ left: 34 }} /><th className="stk" style={{ left: 74 }} />
              {groups.map(g => <th key={g.first} colSpan={g.span} className="gs">{g.name}</th>)}
              <th className="gs stkR" />
            </tr>
            <tr className="h">
              <th className="stk" style={{ left: 0, textAlign: 'center' }}>
                <input type="checkbox" title="Tick all drafts on screen" style={{ width: 'auto', margin: 0 }}
                  checked={vis.some(([r]) => pickable(r)) && vis.filter(([r]) => pickable(r)).every(([r]) => picked.has(keyOf(r)))}
                  onChange={e => setPicked(e.target.checked ? new Set(vis.filter(([r]) => pickable(r)).map(([r]) => keyOf(r))) : new Set())} />
              </th>
              <th className="stk" style={{ left: 34 }}>#</th>
              <th className="stk" style={{ left: 74, boxShadow: '1px 0 0 var(--border-light)' }}>{tab === 'orders' ? 'Order' : 'Status'}</th>
              {cols.map((c, i) => (
                <th key={c.key} className={groupStart.has(i) ? 'gs' : ''} style={{ textAlign: c.num ? 'right' : 'left' }}>
                  <span style={{ paddingRight: showFilter ? 18 : 0 }}>{c.label}</span>
                  {showFilter && <button className="os-fbtn" data-on={isActive(colFilters[c.key]) || sortBy?.key === c.key ? '1' : undefined}
                    onMouseDown={e => { e.stopPropagation(); e.preventDefault() }}
                    onClick={e => { e.stopPropagation(); const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenuCol(m => m && m.key === c.key ? null : { key: c.key, label: c.label, left: b.left, top: b.bottom + 4 }) }}>
                    {sortBy?.key === c.key ? (sortBy.dir === 'asc' ? '↑' : '↓') : '▾'}</button>}
                  <span className="os-rz" onMouseDown={e => { e.preventDefault(); e.stopPropagation(); resizeRef.current = { key: c.key, startX: e.clientX, startW: W(c) }; document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none' }}
                    onDoubleClick={() => setWidths(p => { const n = { ...p }; delete n[c.key]; try { localStorage.setItem(lsKey('w'), JSON.stringify(n)) } catch {} return n })} title="Drag to resize · double-click to reset" />
                </th>
              ))}
              <th className="gs stkR">Action</th>
            </tr>
          </thead>
          <tbody>
            {vis.map(([row, ri], r) => {
              const st = statusOf(row); const k = keyOf(row)
              const oi = row.orderNumber ? orderInfo[String(row.orderNumber).trim()] : null
              const cls = oi?.hold ? 'os-hold' : row.requestEdit ? 'os-chg' : st === 'rejected' ? 'os-ret' : ''
              const chg = cellChanges(row)
              const nChg = (changes[String(row.orderNumber || '').trim()] || []).length
              return (
                <tr key={k || ri} data-k={k} data-i={r} className={cls}>
                  <td className="stk" style={{ left: 0, textAlign: 'center' }}>
                    {pickable(row) && <input type="checkbox" checked={picked.has(k)} style={{ width: 'auto', margin: 0 }}
                      onChange={() => setPicked(p => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n })} />}
                  </td>
                  <td className="stk os-rn" style={{ left: 34 }}>{ri + 1}</td>
                  <td className="stk" style={{ left: 74, boxShadow: '1px 0 0 var(--border-light)' }}><StatusCell row={row} hold={oi?.hold ? (oi.holdReason || 'no reason given') : null} nChanges={nChg} onChanges={() => setChgModal(String(row.orderNumber))} onOrder={() => setBatchOrder(String(row.orderNumber))} /></td>
                  {cols.map((c, ci) => {
                    const editing = editingCell?.row === r && editingCell?.col === ci
                    const sel = selectedCell?.row === r && selectedCell?.col === ci
                    const rng = inRange(r, ci)
                    const val = valueOf(row, c)
                    const warn = editing ? '' : warnOf(row, ri, c)
                    const lockedCell = c.virtual || c.ro || isRowLocked(row)
                    const lab = c.key === 'labNo' && ['PENDING', 'RFD'].includes(String(val).trim().toUpperCase())
                    const cc = chg[c.key] || []
                    const was = !c.virtual && (row.requestEdit || statusOf(row) === 'edit-request') && row.editHistory && String(DI(c.key)) in row.editHistory ? String(row.editHistory[String(DI(c.key))] ?? '') : null
                    return (
                      <td key={c.key} data-c={ci} className={`${groupStart.has(ci) ? 'gs' : ''}${warn ? ' os-warn' : ''}${was !== null ? ' os-was' : cc.length ? ` os-c${Math.min(cc.length, 3)}` : ''}${sel || rng ? ' os-sel' : ''}${lockedCell ? ' os-ro' : ''}`}
                        style={{ textAlign: c.num ? 'right' : 'left', whiteSpace: wrapText && !c.num ? 'normal' : 'nowrap', overflowWrap: wrapText ? 'anywhere' : undefined, textOverflow: wrapText ? 'clip' : undefined }}
                        title={!editing && cc.length ? `Changed ${cc.length} time${cc.length > 1 ? 's' : ''}:\n` + cc.map(changeLine).join('\n') : !editing && !wrapText && String(val).length > 18 ? String(val) : undefined}
                        onMouseDown={e => onCellDown(r, ci, e)} onMouseEnter={() => onCellEnter(r, ci)} onDoubleClick={() => startEdit(r, ci)}>
                        {editing ? (<>
                          <input ref={inputRef} value={editValue} autoComplete="off"
                            onChange={e => setEditValue(e.target.value)} onBlur={() => commitEdit()} onKeyDown={onEditKey}
                            style={{ width: '100%', border: 0, outline: 0, padding: 0, background: 'transparent', font: 'inherit', color: 'inherit', textAlign: c.num ? 'right' : 'left' }} />
                        </>) : c.key === '_batches' && row.orderNumber ? (
                          <button className="lab-btn sm" onMouseDown={e => e.stopPropagation()} onClick={() => setBatchOrder(String(row.orderNumber))}>{val ? `${val} batch${Number(val) > 1 ? 'es' : ''}` : 'no batch'} ▸</button>
                        ) : c.key === '_delivery' && val ? (
                          <span>{val}{oi?.status !== 'done' && String(oi?.delivery || '').slice(0, 10) < new Date().toISOString().slice(0, 10) && <span className="lab-chip bad" style={{ marginLeft: 6 }}>late</span>}</span>
                        ) : c.key === '_hold' && val ? (
                          <span style={{ color: 'var(--danger)', fontWeight: 600 }}>⏸ {val}</span>
                        ) : c.key === '_where' && val ? (
                          <span className={`lab-chip ${orderInfo[row.orderNumber]?.status === 'done' ? 'ok' : orderInfo[row.orderNumber]?.status === 'cancelled' ? 'bad' : orderInfo[row.orderNumber]?.status === 'in-process' ? 'info' : 'warn'}`}>{val}</span>
                        ) : lab ? <span className="lab-chip neutral">{String(val).trim().toUpperCase() === 'RFD' ? 'RFD' : 'Pending'}</span>
                          : has(val) ? <span>{String(val)}</span> : <span className="os-nil">{lockedCell ? '—' : ''}</span>}
                        {warn && <div className="os-wl">⚠ {warn}</div>}
                        {was !== null && !editing && <div className="os-sub" style={{ color: '#92400E' }}>was {was || '(empty)'}</div>}
                      </td>
                    )
                  })}
                  <td className="gs stkR" onMouseDown={e => e.stopPropagation()}>
                    <RowAction row={row} onSend={() => setSendModal([k])} onWithdraw={() => withdraw(row)} onAsk={() => askChange(row)}
                      onSendChange={() => sendChange(row)} onCancelChange={() => cancelChange(row)} onWithdrawChange={() => withdrawChange(row)} onDelete={() => deleteRowByKey(k)} />
                  </td>
                </tr>
              )
            })}
            {vis.length === 0 && <tr><td colSpan={cols.length + 4} style={{ padding: 40, textAlign: 'center', color: 'var(--text-tertiary)' }}>
              {search ? 'Nothing matches the search.' : tab === 'orders' ? 'No orders yet.' : tab === 'sent' ? 'Nothing is waiting with the office.' : tab === 'returned' ? 'Nothing was returned.' : 'No rows — click + Add row.'}</td></tr>}
          </tbody>
        </table>
      </div>

      {/* suggestions while typing (Customer, Article, Finish, Packing, Colour…) */}
      {sugs.length > 0 && cellBox && (() => {
        const up = cellBox.bottom + 8 + sugs.length * 34 > window.innerHeight
        return (
          <div className="lab-menu" onMouseDown={e => e.preventDefault()}
            style={{ position: 'fixed', left: Math.max(8, Math.min(cellBox.left, window.innerWidth - 380)), width: Math.max(cellBox.width, 300), maxWidth: 420,
              ...(up ? { bottom: window.innerHeight - cellBox.top + 4 } : { top: cellBox.bottom + 4 }) }}>
            {sugs.map((v, i) => (
              <button key={v} className="lab-menu-item" style={i === sugIdx ? { background: 'var(--accent-light)' } : undefined}
                onMouseEnter={() => setSugIdx(i)} onClick={() => commitEdit(v)}>{hiMatch(v)}</button>
            ))}
            <div style={{ fontSize: 10.5, color: 'var(--text-tertiary)', padding: '4px 9px 2px' }}>↑ ↓ to choose · Enter to take · Esc to keep what you typed</div>
          </div>
        )
      })()}

      {/* Lab No picker */}
      {labPop && editingCell && editRow && (
        <div className="lab-menu" style={{ position: 'fixed', left: labPop.left, ...(labPop.up ? { bottom: window.innerHeight - labPop.top } : { top: labPop.top }), width: 450, padding: 0, maxHeight: 330, display: 'flex', flexDirection: 'column' }}
          onMouseDown={e => e.preventDefault()}>
          <div style={{ padding: '9px 12px 6px' }}>
            <div style={{ fontWeight: 700, fontSize: 12.5 }}>Lab No for {editRow.subParty || 'this customer'} — from the Lab</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>Approved first · picking one fills the Colour when it is empty</div>
          </div>
          <div style={{ overflow: 'auto', flex: 1 }}>
            {!has(editRow.subParty) ? <div className="os-lab-empty">Fill in the Sub Party first.</div>
              : norm(editRow.subParty).length < 3 ? <div className="os-lab-empty">Write the customer's full name to see its lab dips.</div>
              : labList === 'loading' || labList === undefined ? <div className="os-lab-empty">Loading…</div>
              : labList.length === 0 ? <div className="os-lab-empty">No lab dips of this customer in the Lab.</div>
              : labList.map((x: any) => (
                <div key={x.id} className="os-lab-opt">
                  <span style={{ flex: 1, minWidth: 0 }}><b>{x.shade || '—'}</b> <span style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>{x.id}</span></span>
                  {x.approved
                    ? <button className="lab-chip ok" style={{ border: 0, cursor: 'pointer' }} onClick={() => pickLab(x.approved, x.shade)}>✓ {x.approved}</button>
                    : <span style={{ display: 'flex', gap: 3, flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: 260 }}>
                        {x.labNumbers.slice(0, 6).map((n: string) => <button key={n} className="lab-chip warn" style={{ border: 0, cursor: 'pointer' }} title="Submitted — waiting for the party's decision" onClick={() => pickLab(n, x.shade)}>{n}</button>)}
                      </span>}
                </div>))}
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '8px 12px', borderTop: '1px solid var(--border-light)', background: 'var(--bg-secondary)', borderRadius: '0 0 9px 9px' }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>Not here?</span>
            <button className="lab-btn sm" onClick={() => pickLab('PENDING')}>Pending</button>
            <button className="lab-btn sm" onClick={() => pickLab('RFD')}>RFD</button>
            <button className="lab-btn sm" onClick={() => { setLabPop(null); setEditValue('As per lot no '); setTimeout(() => inputRef.current?.focus(), 0) }}>As per lot no…</button>
            <button className="lab-btn sm ghost" onClick={() => { setLabPop(null); setTimeout(() => inputRef.current?.focus(), 0) }}>Type another</button>
          </div>
        </div>
      )}

      {/* the check before sending */}
      {sendModal && (() => {
        const list = sendModal.map(k => rows.find(r => keyOf(r) === k)).filter(Boolean) as any[]
        const ready = list.filter(r => !missingForSend(r).length)
        return (
          <div className="modal-overlay" onClick={() => setSendModal(null)}>
            <div className="modal" style={{ maxWidth: 640 }} onClick={e => e.stopPropagation()}>
              <div className="modal-header"><span className="modal-title">➤ Send {list.length} row{list.length > 1 ? 's' : ''} to the office</span><button className="small" onClick={() => setSendModal(null)}>✕</button></div>
              <div style={{ maxHeight: '55vh', overflow: 'auto', margin: '0 -4px' }}>
                {list.map(r => {
                  const miss = missingForSend(r); const ri = rows.indexOf(r)
                  const dup = rows.findIndex((x, i) => i !== ri && has(r.challanNo) && norm(x.challanNo) === norm(r.challanNo))
                  return (
                    <div key={keyOf(r)} style={{ display: 'flex', gap: 10, padding: '9px 4px', borderBottom: '1px solid var(--border-light)', alignItems: 'flex-start' }}>
                      <span className={`lab-chip ${miss.length ? 'bad' : 'ok'}`} style={{ marginTop: 1 }}>{miss.length ? '!' : '✓'}</span>
                      <div style={{ fontSize: 12.5 }}>
                        <b>Row {ri + 1}</b> · {[r.subParty, r.article, r.color || r.labNo, r.lotNo && `Lot ${r.lotNo}`, has(r.qtyKg) && `${r.qtyKg} kg`, has(r.noOfTa) && `${r.noOfTa} taka`].filter(Boolean).join(' · ')}
                        {miss.length ? <div style={{ color: 'var(--danger)', fontWeight: 600, fontSize: 11.5 }}>Missing: {miss.join(', ')}</div> : <div style={{ color: 'var(--text-tertiary)', fontSize: 11.5 }}>ready to send</div>}
                        {dup >= 0 && <div style={{ color: '#B45309', fontWeight: 600, fontSize: 11.5 }}>⚠ Challan {r.challanNo} is also on row {dup + 1} — check it is not the same lot twice</div>}
                        {!has(r.typeOfPacking) && !miss.length && <div style={{ color: 'var(--text-tertiary)', fontSize: 11.5 }}>Packing is empty — not required, the office can fill it</div>}
                      </div>
                    </div>
                  )
                })}
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                <button onClick={() => setSendModal(null)}>Cancel</button>
                <button className="primary" disabled={!ready.length} onClick={() => doSend(ready.map(keyOf))}>
                  ➤ {ready.length === list.length ? `Send ${ready.length > 1 ? `${ready.length} rows` : ''}`.trim() : ready.length ? `Send the ${ready.length} ready row${ready.length > 1 ? 's' : ''} only` : 'Nothing ready to send'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {chgModal && (
        <div className="modal-overlay" onClick={() => setChgModal(null)}>
          <div className="modal" style={{ maxWidth: 760 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><span className="modal-title">✎ Changes on {chgModal}</span><button className="small" onClick={() => setChgModal(null)}>✕</button></div>
            <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                <thead><tr>{['When', 'What', 'Was', 'Now', 'Who'].map(h => <th key={h} style={{ textAlign: 'left', padding: '7px 8px', borderBottom: '1px solid var(--border-light)', fontSize: 12, color: 'var(--text-secondary)' }}>{h}</th>)}</tr></thead>
                <tbody>{(changes[chgModal] || []).map((c: any, i: number) => (
                  <tr key={i} style={{ borderBottom: '1px solid var(--border-light)' }}>
                    <td style={{ padding: '7px 8px', whiteSpace: 'nowrap' }}>{fmtWhen(c.created_at)}</td>
                    <td style={{ padding: '7px 8px', fontWeight: 600 }}>{(c.label === 'Customer' ? 'Sub Party' : c.label) || c.field}</td>
                    <td style={{ padding: '7px 8px', color: '#991B1B', textDecoration: 'line-through' }}>{showVal(c.old_value, c.field)}</td>
                    <td style={{ padding: '7px 8px', color: '#065F46', fontWeight: 700 }}>{showVal(c.new_value, c.field)}</td>
                    <td style={{ padding: '7px 8px' }}><span className={`lab-chip ${c.source === 'unit' ? 'info' : 'neutral'}`}>{c.source === 'unit' ? 'Unit' : 'Office'}</span> {c.changed_by || '—'}{c.approved_by ? <span style={{ color: 'var(--text-tertiary)' }}> · accepted by {c.approved_by}</span> : null}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {batchOrder && sheetId && <OrderBatchesPanel sheetId={sheetId} orderNumber={batchOrder} onClose={() => setBatchOrder(null)} />}
      {menuCol && (
        <ColumnFilterMenu title={menuCol.label} anchor={{ left: menuCol.left, top: menuCol.top }}
          allValues={rows.filter(r => inTab(r, tab)).map(r => { const c = [...COLS, ...ORDER_EXTRA].find(x => x.key === menuCol.key); return c ? valueOf(r, c) : '' })}
          filter={colFilters[menuCol.key]} sortDir={sortBy?.key === menuCol.key ? sortBy.dir : null}
          onApply={f => setColFilters(p => ({ ...p, [menuCol.key]: f }))}
          onSort={dir => setSortBy(dir ? { key: menuCol.key, dir } : null)} onClose={() => setMenuCol(null)} />
      )}

      {/* status line */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '6px 4px 0', fontSize: 11.5, color: 'var(--text-tertiary)' }}>
        <span>{vis.filter(([r]) => !isEmptyRow(r)).length} rows{stats.count > 1 ? ` · Sum ${stats.sum.toFixed(2)} · Count ${stats.count}` : ''}</span>
        <span>
          <span className="lab-chip neutral">✎ Draft</span> you are filling it ·{' '}
          <span className="lab-chip warn">⏳ Sent to office</span> waiting (Withdraw to change it) ·{' '}
          <span className="lab-chip ok">✓ Order</span> approved (Ask to change) ·{' '}
          <span className="lab-chip bad">↩ Returned</span> fix it and Send again
        </span>
        <span>Changed after the order was made: <span className="os-key os-c1">1 change</span> <span className="os-key os-c2">2 changes</span> <span className="os-key os-c3">3 or more</span> · <span className="os-key os-hold-key">⏸ On hold</span> · hover a coloured cell to see who changed it</span>
      </div>
    </div>
  )
}

function statusText(r: any): string {
  const s = statusOf(r)
  if (r.requestEdit) return `Changing ${r.orderNumber}`
  if (s === 'edit-request') return `Change sent (${r.orderNumber})`
  if (r.orderNumber) return `Order ${r.orderNumber}`
  return ({ draft: 'Draft', pending: 'Sent to office', approving: 'Being approved', rejected: 'Returned' } as Record<string, string>)[s] || s
}

function StatusCell({ row, onOrder, hold, nChanges, onChanges }: { row: any; onOrder: () => void; hold: string | null; nChanges: number; onChanges: () => void }) {
  const extra = <>
    {hold !== null && <div style={{ marginTop: 3 }}><span className="lab-chip bad" title={hold}>⏸ On hold</span></div>}
    {nChanges > 0 && <div style={{ marginTop: 3 }}><button className="lab-chip violet" style={{ border: 0, cursor: 'pointer' }} onMouseDown={e => e.stopPropagation()} onClick={onChanges} title="What was changed, by whom">✎ {nChanges} change{nChanges > 1 ? 's' : ''}</button></div>}
  </>
  return <>{statusMain(row, onOrder)}{extra}</>
}
function statusMain(row: any, onOrder: () => void) {
  const s = statusOf(row)
  const sub = (t: string, c?: string) => <div className="os-sub" style={c ? { color: c } : undefined} title={t}>{t}</div>
  if (row.requestEdit) return <><span className="lab-chip warn">✎ Changing {row.orderNumber}</span>{sub('Send the change when done')}</>
  if (s === 'edit-request') return <><span className="lab-chip warn">⏳ Change sent</span>{sub(`${row.orderNumber} · ${fmtWhen(row.submittedOn)}`)}</>
  if (row.orderNumber) return <>
    <button className="lab-chip ok" style={{ border: 0, cursor: 'pointer' }} onMouseDown={e => e.stopPropagation()} onClick={onOrder} title="See this order's batches">✓ Order {row.orderNumber}</button>
    {s === 'edit-accepted' ? sub('change accepted') : row.rejectionReason ? sub(`change not accepted: ${row.rejectionReason}`, 'var(--danger)') : null}
  </>
  if (s === 'pending') return <><span className="lab-chip warn">⏳ Sent to office</span>{sub(fmtWhen(row.submittedOn))}</>
  if (s === 'approving') return <><span className="lab-chip info">⏳ Being approved</span></>
  if (s === 'rejected') return <><span className="lab-chip bad">↩ Returned</span>{sub(row.rejectionReason || 'see the office', 'var(--danger)')}</>
  if (isEmptyRow(row)) return <span className="os-nil">new row</span>
  return <span className="lab-chip neutral">✎ Draft</span>
}

function RowAction({ row, onSend, onWithdraw, onAsk, onSendChange, onCancelChange, onWithdrawChange, onDelete }: Record<string, any>) {
  const s = statusOf(row)
  if (row.requestEdit) return <span style={{ display: 'flex', gap: 4 }}>
    <button className="lab-btn sm primary" onClick={onSendChange}>➤ Send change</button>
    <button className="lab-btn sm ghost" onClick={onCancelChange} title="Put the order's values back">✕ Cancel</button></span>
  if (s === 'edit-request') return <button className="lab-btn sm ghost" onClick={onWithdrawChange}>↶ Withdraw change</button>
  if (row.orderNumber) return s === 'approving' ? null : <button className="lab-btn sm" onClick={onAsk}>✎ Ask to change</button>
  if (s === 'pending') return <button className="lab-btn sm ghost" onClick={onWithdraw}>↶ Withdraw</button>
  if (s === 'approving') return null
  return <span style={{ display: 'flex', gap: 4 }}>
    {!isEmptyRow(row) && <button className="lab-btn sm primary" onClick={onSend}>➤ {s === 'rejected' ? 'Send again' : 'Send'}</button>}
    <button className="lab-btn sm ghost icon" title="Delete this row" onClick={onDelete}>🗑</button></span>
}
