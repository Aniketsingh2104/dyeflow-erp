'use client'

// First Process Batch — batches that are split and wait to be sent to the first
// process of their route. Tabs by planned date (Missed · Today · Next 3 days ·
// Later · No date · On hold), grouped by first process.
// Setup → Factory Settings "First Process — planned date" (admin):
//   🔒 Block   — a batch needs the Date Calculator date of its first process (as before)
//   🔓 Unblock — it can be sent without a date; the date is added later
// The database checks the same rule when a batch is sent (df_send_first).
import { dateColFor, canonicalCode } from '@/lib/processCodes'
import React, { useEffect, useState, useMemo, useCallback } from 'react'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import { getCollabInfo } from '@/lib/collab'
import { machineLines } from '@/lib/machineMap'
import { SubProdCell } from '@/components/SubProd'
import { useIsMobile } from '@/lib/useIsMobile'
import { getProcessList } from '@/lib/db'
import MobileFirstProcess from '@/components/MobileFirstProcess'

const COLS_SHOWN_KEY = 'firstproc.cols.v2'
const WIDTHS_KEY = 'firstproc.widths.v2'
const GROUP_KEY = 'firstproc.group'
const FILTER_ROW_KEY = 'firstproc.filterRow'

// optional = hidden until ticked in "▦ Columns" (remembered in this browser)
type Col = { key: string; label: string; w: number; optional?: boolean; num?: boolean; noFilter?: boolean }
const COLUMNS: Col[] = [
  { key: 'first_process',   label: 'FIRST PROCESS',  w: 110 },
  { key: 'planned_date',    label: 'PLANNED DATE',   w: 124 },
  { key: 'machine',         label: 'MACHINE · PLAN', w: 150 },
  { key: 'batch_id',        label: 'BATCH ID',       w: 142 },
  { key: 'sub_prod_no',     label: 'SUB PROD NO.',   w: 96 },
  { key: 'order_number',    label: 'ORDER #',        w: 100 },
  { key: 'party',           label: 'PARTY',          w: 70,  optional: true },
  { key: 'sub_party',       label: 'SUB PARTY',      w: 160 },
  { key: 'sales_person',    label: 'SALES PERSON',   w: 120, optional: true },
  { key: 'article',         label: 'ARTICLE',        w: 90 },
  { key: 'blend',           label: 'BLEND',          w: 80,  optional: true },
  { key: 'width',           label: 'WIDTH',          w: 70,  optional: true },
  { key: 'gsm',             label: 'GSM',            w: 70,  optional: true },
  { key: 'color',           label: 'COLOR',          w: 92 },
  { key: 'lab_no',          label: 'LAB NO.',        w: 88 },
  { key: 'lot_no',          label: 'LOT NO.',        w: 106 },
  { key: 'challan_no',      label: 'CHALLAN NO.',    w: 110, optional: true },
  { key: 'qty_kg',          label: 'KG',             w: 62,  num: true },
  { key: 'qty_mtr',         label: 'MTR',            w: 80,  num: true, optional: true },
  { key: 'no_of_taka',      label: 'TAKA',           w: 54,  num: true },
  { key: 'type_of_finish',  label: 'FINISH',         w: 110, optional: true },
  { key: 'type_of_packing', label: 'PACKING',        w: 100, optional: true },
  { key: 'remarks',         label: 'REMARKS',        w: 124 },
  { key: 'supervisor',      label: 'SUPERVISOR',     w: 94 },
  { key: 'route',           label: 'PROCESS ROUTE',  w: 160 },
  { key: 'delivery_date',   label: 'DELIVERY',       w: 100 },
]

const TABS: { key: string; label: string; dot?: boolean }[] = [
  { key: 'all',     label: 'All' },
  { key: 'missed',  label: 'Missed', dot: true },
  { key: 'today',   label: 'Today' },
  { key: 'soon',    label: 'Next 3 days' },
  { key: 'later',   label: 'Later' },
  { key: 'no_date', label: 'No date' },
  { key: 'hold',    label: 'On hold', dot: true },
  // sent "FMS only" and still running — can be sent to Greige Open from here
  { key: 'sent',    label: 'Sent · not in Greige Open' },
]

const toDisplay = (ymd: string) => {
  if (!ymd) return '-'
  const p = ymd.slice(0,10).split('-')
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : ymd
}
const ddmm = (ymd: any) => { const p = String(ymd || '').slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}` : '' }

// How many days out still counts as "due soon" rather than "on track".
const DUE_SOON_DAYS = 3

/** Urgency of a batch's planned first-process date relative to today.
 *  Works off the raw ISO date (planned_date_raw), not the localized display
 *  string, so the day-difference math is unambiguous. */
function getUrgency(rawDate: string | null): { status: 'overdue' | 'due_soon' | 'on_track' | 'no_date'; daysDiff: number | null; label: string } {
  if (!rawDate) return { status: 'no_date', daysDiff: null, label: '⚠ No Date' }
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const target = new Date(rawDate.slice(0, 10) + 'T00:00:00')
  const daysDiff = Math.round((target.getTime() - today.getTime()) / 86400000)
  if (daysDiff < 0)  return { status: 'overdue',  daysDiff, label: `${Math.abs(daysDiff)}d overdue` }
  if (daysDiff === 0) return { status: 'due_soon', daysDiff, label: 'Due today' }
  if (daysDiff <= DUE_SOON_DAYS) return { status: 'due_soon', daysDiff, label: `Due in ${daysDiff}d` }
  return { status: 'on_track', daysDiff, label: toDisplay(rawDate) }
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function FirstProcessBatchPage() {
  const [batches,    setBatches]    = useState<any[]>([])
  const [allBatchesRaw, setAllBatchesRaw] = useState<any[]>([])
  const [procs,      setProcs]      = useState<any[]>([])
  const [block,      setBlock]      = useState(true)      // Factory Settings: planned date needed to send
  const [loading,    setLoading]    = useState(true)
  const [tab,        setTab]        = useState('all')
  const [search,     setSearch]     = useState('')
  const [supFilter,  setSupFilter]  = useState('all')
  const [colFilters, setColFilters] = useState<Record<string,string>>({})
  const [colsMenu,   setColsMenu]   = useState(false)
  const [shown, setShown] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(COLS_SHOWN_KEY) || '[]')) } catch { return new Set() }
  })
  const [colWidths, setColWidths] = useState<Record<string, number>>(() => {
    const w = Object.fromEntries(COLUMNS.map(c => [c.key, c.w]))
    try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(WIDTHS_KEY) || '{}'))) if (k in w && typeof v === 'number' && v >= 50) w[k] = v } catch {}
    return w
  })
  const [group, setGroup] = useState<boolean>(() => { try { return localStorage.getItem(GROUP_KEY) !== '0' } catch { return true } })
  const [filterRow, setFilterRow] = useState<boolean>(() => { try { return localStorage.getItem(FILTER_ROW_KEY) === '1' } catch { return false } })
  const [selectedBatches, setSelectedBatches] = useState<Set<string>>(new Set())
  const [sending, setSending] = useState(false)
  const [confirmSend, setConfirmSend] = useState(false)
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null)
  const isMobile = useIsMobile()
  const [resizing, setResizing] = useState<{key:string;startX:number;startW:number}|null>(null)

  const procName = useCallback((c: string) => procs.find((p: any) => p.code === c)?.name || c, [procs])

  // ── Load ──────────────────────────────────────────────────────────────────
  // silent = auto-refresh: no spinner, the table just updates in place
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [bRes, oRes, dpRes, repairRes, machRes, gateRes, procRes, goRes] = await Promise.all([
        fetch('/api/batches', { cache:'no-store' }).then(r=>r.json()),
        fetch('/api/orders',  { cache:'no-store' }).then(r=>r.json()),
        fetch('/api/date-plans',          { cache:'no-store' }).then(r=>r.json()).catch(()=>({data:[]})),
        fetch('/api/repairing-orders',    { cache:'no-store' }).then(r=>r.json()).catch(()=>({data:[]})),
        fetch('/api/machines',            { cache:'no-store' }).then(r=>r.json()).catch(()=>({data:[]})),
        fetch('/api/setup/settings?key=firstProcessGate', { cache:'no-store' }).then(r=>r.json()).catch(()=>({})),
        getProcessList().catch(() => ({ data: [] as any[] })),
        fetch('/api/greige-open?ids=1', { cache:'no-store' }).then(r=>r.json()).catch(()=>({data:[]})),
      ])
      const inGreigeOpen = new Set<string>(goRes?.data || [])
      setBlock(gateRes?.value?.block !== false)
      setProcs((procRes as any).data || [])
      const machName: Record<string, string> = {}
      for (const m of (machRes.data || []) as any[]) machName[m.id] = m.name
      const allBatches: any[] = bRes.data  || []
      const allOrders:  any[] = oRes.data  || []
      setAllBatchesRaw(allBatches)  // full unfiltered list — needed for collab-partner cross-checks
      const datePlans:  any[] = dpRes.data || []
      // Build set of batch UUIDs in repairing_orders with status='pending' (not yet split)
      const repairPendingUUIDs = new Set(
        ((repairRes.data || []) as any[])
          .filter((r: any) => r.status === 'pending')
          .map((r: any) => r.batch_id)
          .filter(Boolean)
      )

      const oMap: Record<string,any> = {}
      for (const o of allOrders) oMap[o.id] = o
      const dpMap: Record<string,any> = {}
      for (const dp of datePlans) dpMap[dp.batch_id] = dp

      // waiting = pending, never sent · sent = running on the FMS pages and not in Greige Open yet
      const isSent = (b: any) => b.status !== 'pending' && !['done', 'written-off', 'reprocessed', 'repairing'].includes(b.status)
        && !b.is_done && (!!b.current_process || !!b.sent_at) && !inGreigeOpen.has(b.id)
      const rows = allBatches
        .filter(b =>
          (b.status === 'pending' || isSent(b)) &&
          !repairPendingUUIDs.has(b.id) &&    // exclude unsplit repair batches
          oMap[b.order_id]?.status !== 'cancelled'
        )
        .map(b => {
          const order = oMap[b.order_id] || {}
          const route: string[] = (b.process_route?.length ? b.process_route : order.process_route) || []
          const firstProc = route[0] ? canonicalCode(route[0]) : ''
          const dp = dpMap[b.id] || {}
          const col = dateColFor(firstProc)
          const sent = b.status !== 'pending'
          const plannedDateRaw = sent ? null : ((col && dp[col]) || (dp.dates && dp.dates[firstProc]) || null)
          const plannedDate = plannedDateRaw ? toDisplay(plannedDateRaw) : '-'
          const pd = order.planned_dates || {}
          const plan = b.date_calc_plan || {}
          const lines = machineLines(b, order, machName)
          const firstLine = lines.find((l: any) => canonicalCode(l.code) === firstProc)
          return {
            id:              b.id,
            sent,
            sent_at:         b.sent_at || null,
            now_at:          b.current_process ? canonicalCode(b.current_process) : '',
            batch_id:        b.batch_id || b.id,
            sub_prod_no:     b.sub_prod_no || null,
            order_id:        b.order_id,
            machine_id:      b.machine_id || null,
            date_calc_plan:  b.date_calc_plan || null,
            order_number:    order.order_number   || '-',
            hold:            order.status === 'hold',
            hold_reason:     order.hold_reason    || '',
            party:           order.party          || '-',
            sub_party:       order.sub_party      || '-',
            sales_person:    order.sales_person   || '-',
            article:         order.article        || '-',
            blend:           order.blend          || '-',
            width:           order.width          || '-',
            gsm:             order.gsm            || '-',
            color:           order.color          || '-',
            lab_no:          order.lab_no         || '-',
            lot_no:          order.lot_no         || '-',
            challan_no:      order.challan_no     || '-',
            qty_kg:          b.kg                 || '-',
            qty_mtr:         b.mtr || order.qty_mtr  || '-',
            no_of_taka:      b.taka || order.no_of_taka || '-',
            type_of_finish:  order.type_of_finish  || '-',
            type_of_packing: order.type_of_packing || '-',
            remarks:         order.remarks        || '',
            route,
            first_process:   firstProc,
            planned_date:    plannedDate,
            planned_date_raw: plannedDateRaw,
            // Delivery date = Final Dispatch (same as the Orders page): this batch's own plan first
            delivery_raw:    dp.d_finaldispatch || pd.FinalDispatch || dp.d_dispatch || order.delivery_date || pd.Dispatch || null,
            supervisor:      order.supervisors?.name || '-',
            // machine of the FIRST process (else the batch's machine) + its plan no. on that machine
            machine:         firstLine ? firstLine.names.join(', ') : (b.machines?.name || order.machines?.name || '-'),
            plan_no:         plan.byProcess?.[firstProc] ?? null,
            plan_date:       plan.byProcessDates?.[firstProc] || null,
            process_route:   route,
          }
        })
      setBatches(rows)
    } catch(err) { console.error(err) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load(true))

  // ── Column resize ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => {
      const diff = e.pageX - resizing.startX
      setColWidths(prev => ({ ...prev, [resizing.key]: Math.max(50, resizing.startW + diff) }))
    }
    const onUp = () => {
      setResizing(null)
      setColWidths(p => { try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(p)) } catch {} return p })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup',   onUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup',   onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [resizing])

  // ── Close the Columns menu on outside click / Esc ─────────────────────────
  useEffect(() => {
    if (!colsMenu) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'mousedown' && (e.target as HTMLElement | null)?.closest?.('.ord-colsmenu, .fp-colsbtn')) return
      setColsMenu(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [colsMenu])

  /** can this batch be ticked / sent? Hold: never. Block: needs the planned date. */
  const canSend = useCallback((b: any) => b.sent || (!b.hold && (!block || !!b.planned_date_raw)), [block])
  const whyNot = (b: any) => b.sent ? '' : b.hold ? 'Order on hold — release the hold first'
    : (block && !b.planned_date_raw) ? 'No planned date — generate it in Date Calculator' : ''

  const inTab = useCallback((b: any, t: string) => {
    if (t === 'sent') return !!b.sent
    if (b.sent) return false
    if (t === 'all') return true
    if (t === 'hold') return b.hold
    if (b.hold) return false
    const u = getUrgency(b.planned_date_raw)
    switch (t) {
      case 'missed':  return u.status === 'overdue'
      case 'today':   return u.daysDiff === 0
      case 'soon':    return u.status === 'due_soon' && u.daysDiff !== 0
      case 'later':   return u.status === 'on_track'
      case 'no_date': return u.status === 'no_date'
    }
    return true
  }, [])

  const textOf = useCallback((b: any, key: string): string => {
    switch (key) {
      case 'route': return (b.route || []).join('/')
      case 'first_process': return `${b.first_process} ${procName(b.first_process)}`
      case 'machine': return `${b.machine} ${b.plan_no ? '#' + b.plan_no : ''}`
      case 'delivery_date': return b.delivery_raw ? toDisplay(b.delivery_raw) : ''
    }
    return String(b[key] ?? '')
  }, [procName])

  // ── Filtered rows ─────────────────────────────────────────────────────────
  const base = useMemo(() => {
    const q = search.trim().toLowerCase()
    return batches.filter(b => {
      if (q && !['batch_id', 'sub_prod_no', 'order_number', 'party', 'sub_party', 'article', 'color', 'lab_no', 'lot_no', 'challan_no', 'remarks', 'supervisor', 'machine']
        .some(k => String(b[k] ?? '').toLowerCase().includes(q))) return false
      if (supFilter !== 'all' && b.supervisor !== supFilter) return false
      for (const [key, val] of Object.entries(colFilters)) {
        if (!val.trim()) continue
        if (!textOf(b, key).toLowerCase().includes(val.toLowerCase())) return false
      }
      return true
    })
  }, [batches, search, supFilter, colFilters, textOf])

  const tabCounts = useMemo(() => Object.fromEntries(TABS.map(t => [t.key, base.filter(b => inTab(b, t.key)).length])), [base, inTab])

  const filtered = useMemo(() => {
    // Most overdue first, then soonest-due, then on-track chronologically,
    // then rows with no planned date; held orders last.
    const rank: Record<string, number> = { overdue: 0, due_soon: 1, on_track: 2, no_date: 3 }
    const rows = base.filter(b => inTab(b, tab)).slice().sort((a, b) => {
      if (a.hold !== b.hold) return a.hold ? 1 : -1
      const ua = getUrgency(a.planned_date_raw)
      const ub = getUrgency(b.planned_date_raw)
      if (rank[ua.status] !== rank[ub.status]) return rank[ua.status] - rank[ub.status]
      if (ua.daysDiff == null || ub.daysDiff == null) return 0
      return ua.daysDiff - ub.daysDiff
    })
    if (!group) return rows
    // groups in Process Master order; inside a group the order above is kept
    const pos = (c: string) => { const i = procs.findIndex((p: any) => p.code === c); return i < 0 ? 999 : i }
    return rows.map((r, i) => ({ r, i })).sort((x, y) => (pos(x.r.first_process) - pos(y.r.first_process)) || x.r.first_process.localeCompare(y.r.first_process) || (x.i - y.i)).map(x => x.r)
  }, [base, inTab, tab, group, procs])
  const filteredKg = useMemo(() => filtered.reduce((t, b) => t + (parseFloat(b.qty_kg) || 0), 0), [filtered])
  const supervisorsList = useMemo(() => [...new Set(batches.map(b => b.supervisor).filter((x: string) => x && x !== '-'))].sort(), [batches])

  const visibleCols = COLUMNS.filter(c => !c.optional || shown.has(c.key))
  const toggleCol = (key: string) => setShown(prev => {
    const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key)
    try { localStorage.setItem(COLS_SHOWN_KEY, JSON.stringify([...n])) } catch {}
    return n
  })
  const activeColFilters = Object.values(colFilters).filter(v => v.trim()).length
  const showToast = (msg: string, err = false) => { setToast({ msg, err }); setTimeout(() => setToast(null), err ? 9000 : 4500) }

  // the ticked batches that can really go (a tick can outlive a hold / a setting change)
  const sentTab = tab === 'sent'
  const selected = useMemo(() => batches.filter(b => selectedBatches.has(b.id) && canSend(b) && !!b.sent === sentTab), [batches, selectedBatches, canSend, sentTab])
  // ➕ Send to Greige Open (tab "Sent · not in Greige Open", and after "FMS + Greige Open")
  const addToGreigeOpen = async (ids: string[]): Promise<{ ok: boolean; added?: number; error?: string }> =>
    fetch('/api/greige-open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'add', batch_ids: ids }) })
      .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
  const sendSentToGreige = async () => {
    if (!selected.length) { alert('Select at least one batch'); return }
    setSending(true)
    try {
      const r = await addToGreigeOpen(selected.map(b => b.id))
      setSelectedBatches(new Set())
      await load(true)
      showToast(r.ok ? `✓ ${r.added ?? selected.length} batch(es) sent to Greige Open` : `⚠ Not sent to Greige Open — ${r.error}`, !r.ok)
    } finally { setSending(false) }
  }
  const selectForToday = () => {
    const ids = filtered.filter(b => canSend(b) && (getUrgency(b.planned_date_raw).daysDiff ?? 1) <= 0).map(b => b.id)
    if (!ids.length) { showToast('No batch is due today or missed.', true); return }
    setSelectedBatches(new Set(ids))
  }

  // ── Send to First Process ────────────────────────────────────────────────
  const askSend = () => {
    if (!selected.length) { alert('Select at least one batch'); return }
    setConfirmSend(true)
  }
  const doSend = async (withGreige = false) => {
    setSending(true)
    try {
      // The server sends each batch to the first process of its OWN route, and
      // refuses one that was already sent, is on hold, or (Block) has no date
      const results = await Promise.all(selected.map(b =>
        fetch('/api/batches', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'send_first', id: b.id }),
        }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
          .then(res => ({ b, res }))
      ))
      const okIds = results.filter(x => x.res.ok).map(x => x.b.id)
      const go = withGreige && okIds.length ? await addToGreigeOpen(okIds) : null
      setSelectedBatches(new Set())
      setConfirmSend(false)
      await load(true)
      const byProcess: Record<string,number> = {}
      const failed: string[] = []
      for (const { b, res } of results) {
        if (res.ok) byProcess[res.first_process || b.first_process] = (byProcess[res.first_process || b.first_process] || 0) + 1
        else failed.push(`${b.batch_id}: ${res.error}`)
      }
      const msg = Object.entries(byProcess).map(([p,n]) => `${n} → ${procName(p)}`).join(' · ')
      showToast((msg ? `✓ Sent: ${msg}` : 'Nothing was sent.')
        + (go ? (go.ok ? `  ·  ${go.added ?? okIds.length} also in Greige Open` : `   ⚠ Greige Open not done — ${go.error} (send them from the tab “Sent · not in Greige Open”)`) : '')
        + (failed.length ? `   ⚠ Not sent — ${failed.join(' | ')}` : ''), failed.length > 0 || (!!go && !go.ok))
    } finally { setSending(false) }
  }
  // phone: same rule, simple confirm
  const sendMobile = () => {
    if (!selected.length) { alert('Select at least one batch'); return }
    const nd = selected.filter(b => !b.planned_date_raw).length
    if (!confirm(`Send ${selected.length} batch(es) to their first process?${nd ? `\n${nd} have no planned date — add it later in Date Calculator.` : ''}`)) return
    doSend(confirm('Also send them to Greige Open?\n\nOK = FMS + Greige Open\nCancel = FMS only'))
  }

  // ── Render ────────────────────────────────────────────────────────────────
  // Only blank the page on the true first load
  if (loading && batches.length === 0) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center',
      height:'60vh', color:'var(--text-tertiary)', fontSize:14 }}>
      Loading…
    </div>
  )

  // ── Phone: card layout (components/MobileFirstProcess.tsx)
  if (isMobile) {
    return <MobileFirstProcess rows={filtered} allBatches={allBatchesRaw} selected={selectedBatches} setSelected={setSelectedBatches}
      sending={sending} urgency={getUrgency} canSend={canSend} onSend={sendMobile} onRefresh={load} />
  }

  const sendable = filtered.filter(canSend)
  const allTicked = sendable.length > 0 && sendable.every(b => selectedBatches.has(b.id))
  const urgCls: Record<string, string> = { overdue: 'bad', due_soon: 'soon', on_track: 'ok', no_date: 'nod' }

  const cell = (col: Col, b: any): React.ReactNode => {
    switch (col.key) {
      case 'first_process': return b.first_process
        ? <><span className="ra-code fp-code">{b.first_process}</span> {procName(b.first_process)}</>
        : <span className="ord-nil">no route</span>
      case 'planned_date': {
        if (b.sent) return <>
          <span className="fp-d ok">sent {ddmm(b.sent_at ? new Date(b.sent_at).toLocaleDateString('en-CA') : '')}</span>
          <div className="ord-tiny">{b.now_at ? `now at ${procName(b.now_at)}` : 'FMS only'}</div>
        </>
        const u = getUrgency(b.planned_date_raw)
        return <>
          <span className={`fp-d ${urgCls[u.status]}`}>
            {u.status === 'no_date' ? '⚠ No date' : u.status === 'on_track' ? b.planned_date : `${ddmm(b.planned_date_raw)} · ${u.label}`}
          </span>
          {u.status === 'no_date' && (
            <div className="ord-tiny" style={{ whiteSpace: 'normal' }}>
              {!block && !b.hold ? 'can send · add date later'
                : b.plan_date ? `machine plan ${ddmm(b.plan_date)} — run Date Calculator` : 'Date Calculator'}
            </div>
          )}
        </>
      }
      case 'machine': return <>
        {b.machine !== '-' ? b.machine : <span className="ord-nil">—</span>}
        <div className="ord-tiny">{b.plan_no ? `plan #${b.plan_no}${b.plan_date ? ` · ${ddmm(b.plan_date)}` : ''}` : 'not planned'}</div>
      </>
      case 'batch_id': {
        const info = getCollabInfo(b, b.first_process, allBatchesRaw)
        return <>
          <b style={{ color: 'var(--accent)' }}>{b.batch_id}</b>
          {info.hasCollab && (
            <span title={`Collab with: ${info.partners.map((p: any) => p.batchId).join(', ')}`}
              style={{ marginLeft: 6, fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 8, background: '#DBEAFE', color: '#1E40AF' }}>🔗 Collab</span>
          )}
          {b.hold && <div className="ord-holdline">⏸ On hold{b.hold_reason ? ` · ${b.hold_reason}` : ''}</div>}
        </>
      }
      case 'sub_prod_no': return <SubProdCell value={b.sub_prod_no} />
      case 'sub_party': return <span style={{ color: 'var(--text-secondary)' }}>{b.sub_party}</span>
      case 'qty_kg': return <b>{parseFloat(b.qty_kg) || b.qty_kg}</b>
      case 'remarks': return b.remarks ? <span style={{ fontSize: 11.5 }}>{b.remarks}</span> : <span className="ord-nil">—</span>
      case 'route': return (
        <span className="ord-route">
          {(b.route as string[]).map((c, i) => <span key={i} className={i === 0 ? 'now' : ''} title={procName(c)}>{c}</span>)}
        </span>
      )
      case 'delivery_date': {
        if (!b.delivery_raw) return <span className="ord-nil">—</span>
        const late = -(getUrgency(b.delivery_raw).daysDiff ?? 0)
        return <>{ddmm(b.delivery_raw)}{late > 0 && <> <span className="ord-chip bad">{late} d late</span></>}</>
      }
    }
    return b[col.key] ?? '-'
  }

  return (
    <div className="content" style={{ display:'flex', flexDirection:'column',
      height:'calc(100vh - 42px)', padding:'12px 20px 0', gap:0 }}>

      {/* ── Title + tabs + the admin setting ── */}
      <div className="ord-top">
        <div style={{ fontSize: 15, fontWeight: 700, marginRight: 6 }}>First Process Batch</div>
        <div className="ord-tabs">
          {TABS.map(t => (
            <button key={t.key} className={'ord-tab' + (tab === t.key ? ' cur' : '')} onClick={() => { setTab(t.key); setSelectedBatches(new Set()) }}>
              <b>{tabCounts[t.key] ?? 0}</b>{t.label}
              {t.dot && (tabCounts[t.key] ?? 0) > 0 && <span className="ord-dot" />}
            </button>
          ))}
        </div>
        <span className={'fp-lock' + (block ? '' : ' un')} style={{ marginLeft: 'auto' }}
          title="Setup → Factory Settings → First Process — planned date (admin)">
          {block ? '🔒 Planned date needed to send' : '🔓 Can send without a planned date'} <span style={{ fontWeight: 400, fontSize: 11 }}>(admin setting)</span>
        </span>
      </div>

      {/* ── Toolbar ── */}
      <div className="ord-bar">
        <input value={search} onChange={e => setSearch(e.target.value)} className="ord-search"
          placeholder="Search batch, sub prod no, order, sub party, article, colour, lot…" />
        <button className={'ord-btn' + (filterRow || activeColFilters ? ' on' : '')}
          onClick={() => setFilterRow(v => { try { localStorage.setItem(FILTER_ROW_KEY, v ? '0' : '1') } catch {} return !v })}>
          ⏷ Filter{activeColFilters ? ` (${activeColFilters})` : ''}
        </button>
        {activeColFilters > 0 && <button className="ord-btn" onClick={() => setColFilters({})} title="Clear column filters">✕</button>}
        <select value={supFilter} onChange={e => setSupFilter(e.target.value)} className="ord-sel">
          <option value="all">Supervisor: All</option>
          {supervisorsList.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <button className={'ord-btn' + (group ? ' on' : '')} title="Put the batches of one first process together"
          onClick={() => setGroup(v => { try { localStorage.setItem(GROUP_KEY, v ? '0' : '1') } catch {} return !v })}>▤ Group by first process</button>
        {!sentTab && <button className="ord-btn edit-only" onClick={selectForToday} title="Tick every batch due today or missed (not on hold)">☑ Select all for today</button>}
        <span className="ord-meta"><b>{filtered.length}</b> batch{filtered.length === 1 ? '' : 'es'} · <b>{Math.round(filteredKg).toLocaleString('en-IN')}</b> kg</span>
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn fp-colsbtn' + (colsMenu ? ' on' : '')} onClick={() => setColsMenu(v => !v)}>▦ Columns</button>
          {colsMenu && (
            <div className="ord-colsmenu">
              <div className="ord-mhead">Extra columns</div>
              {COLUMNS.filter(c => c.optional).map(c => (
                <label key={c.key}>
                  <input type="checkbox" checked={shown.has(c.key)} onChange={() => toggleCol(c.key)} />
                  {c.label.charAt(0) + c.label.slice(1).toLowerCase()}
                </label>
              ))}
            </div>
          )}
        </div>
        {sentTab ? (
          <button className={'ord-btn edit-only' + (selected.length ? ' pri' : '')} onClick={sendSentToGreige} disabled={sending || selected.length === 0}
            style={{ opacity: selected.length ? 1 : 0.5 }} title={selected.length === 0 ? 'Tick the batches to send to Greige Open' : ''}>
            {sending ? 'Sending…' : `➕ Send to Greige Open${selected.length > 0 ? ` (${selected.length})` : ''}`}
          </button>
        ) : (
        <button className={'ord-btn edit-only' + (selected.length ? ' pri' : '')} onClick={askSend} disabled={sending || selected.length === 0}
          style={{ opacity: selected.length ? 1 : 0.5 }}
          title={selected.length === 0 ? (block ? 'Tick batches that have a planned date' : 'Tick the batches to send') : ''}>
          {sending ? 'Sending…' : `🚀 Send to Process${selected.length > 0 ? ` (${selected.length})` : ''}`}
        </button>
        )}
        <RefreshStamp />
        <button className="ord-btn" onClick={() => load()} title="Refresh">⟳</button>
      </div>

      {toast && (
        <div style={{ flexShrink: 0, borderRadius: 8, padding: '8px 14px', marginBottom: 8, fontSize: 13, fontWeight: 600,
          background: toast.err ? 'var(--warning-light)' : 'var(--success-light)', color: toast.err ? '#92400E' : 'var(--success)',
          border: `1px solid ${toast.err ? 'var(--warning)' : 'var(--success)'}` }}>
          {toast.msg}
        </div>
      )}

      {/* ── Table ── */}
      <div style={{ flex:1, minHeight:0, background:'var(--bg-primary)', borderRadius:10,
        border:'1px solid var(--border-light)', overflow:'auto' }}>
        <table className="ord-grid" style={{ borderCollapse:'separate', borderSpacing:0, tableLayout:'fixed',
          width: 36 + visibleCols.reduce((s, c) => s + colWidths[c.key], 0), minWidth: '100%' }}>
          <colgroup><col style={{ width: 36 }} />{visibleCols.map(c => <col key={c.key} style={{ width: colWidths[c.key] }} />)}</colgroup>
          <thead>
            <tr className="h">
              <th style={{ textAlign: 'center' }}>
                <input type="checkbox" checked={allTicked} title={block ? 'Select all that have a planned date' : 'Select all'}
                  onChange={e => setSelectedBatches(e.target.checked ? new Set(sendable.map(b => b.id)) : new Set())}
                  style={{ cursor:'pointer', accentColor:'var(--accent)', width:15, height:15 }} />
              </th>
              {visibleCols.map(col => (
                <th key={col.key} className={col.num ? 'num' : ''}>
                  {col.label}
                  <div className="ord-rz" onMouseDown={e => { e.preventDefault(); setResizing({ key: col.key, startX: e.pageX, startW: colWidths[col.key] }) }} />
                </th>
              ))}
            </tr>
            {(filterRow || activeColFilters > 0) && (
              <tr className="f">
                <th />
                {visibleCols.map(col => (
                  <th key={`f-${col.key}`}>
                    {!col.noFilter && (
                      <input value={colFilters[col.key]||''} placeholder="Filter…"
                        onChange={e => setColFilters(p => ({...p,[col.key]:e.target.value}))} />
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
                  style={{ padding:48, textAlign:'center', color:'var(--text-tertiary)', fontSize:14 }}>
                  {batches.length === 0
                    ? 'No batches awaiting first process.'
                    : `No batches in “${TABS.find(t => t.key === tab)?.label}” with these filters.`}
                </td>
              </tr>
            ) : filtered.map((b, idx) => {
              const head = group && (idx === 0 || filtered[idx - 1].first_process !== b.first_process)
              const ok = canSend(b)
              const grp = head ? filtered.filter(x => x.first_process === b.first_process) : []
              return (
                <React.Fragment key={b.id}>
                  {head && (
                    <tr className="spl-grp">
                      <td colSpan={visibleCols.length + 1}>
                        <span className="ra-code fp-code">{b.first_process || '—'}</span> <b>{b.first_process ? procName(b.first_process) : 'No route'}</b>{' '}
                        <span className="ord-tiny">· {grp.length} batch{grp.length === 1 ? '' : 'es'} · {Math.round(grp.reduce((t, x) => t + (parseFloat(x.qty_kg) || 0), 0) * 10) / 10} kg</span>
                      </td>
                    </tr>
                  )}
                  <tr className={[b.hold ? 'ord-hold' : '', selectedBatches.has(b.id) && ok ? 'ord-sel' : '', idx % 2 ? 'odd' : ''].filter(Boolean).join(' ')}>
                    <td className="ck">
                      <input type="checkbox" className="edit-only"
                        checked={selectedBatches.has(b.id) && ok}
                        disabled={!ok}
                        title={whyNot(b)}
                        onChange={e => setSelectedBatches(prev => {
                          const n = new Set(prev)
                          e.target.checked ? n.add(b.id) : n.delete(b.id)
                          return n
                        })}
                        style={{ cursor: ok ? 'pointer' : 'not-allowed', accentColor:'var(--accent)', width:16, height:16, opacity: ok ? 1 : 0.3 }} />
                    </td>
                    {visibleCols.map(col => <td key={col.key} className={col.num ? 'num' : ''}>{cell(col, b)}</td>)}
                  </tr>
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="ord-legend">
        Planned date = the Date Calculator date of the batch’s first process · red row = order on hold (can’t be sent) ·
        {block ? ' 🔒 a batch without that date can’t be ticked' : ' 🔓 a batch can go without a date — add it later in Date Calculator'} · Delivery = Final Dispatch · “Sent · not in Greige Open” = running batches that were sent FMS only
      </div>

      {/* ── Send confirm ── */}
      {confirmSend && (() => {
        const by: Record<string, number> = {}
        for (const b of selected) by[b.first_process] = (by[b.first_process] || 0) + 1
        const nd = selected.filter(b => !b.planned_date_raw)
        return (
          <div className="modal-overlay" onClick={() => !sending && setConfirmSend(false)}>
            <div className="modal" style={{ maxWidth: 470 }} onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <span className="modal-title">🚀 Send {selected.length} batch{selected.length === 1 ? '' : 'es'}?</span>
                <button className="small" onClick={() => setConfirmSend(false)}>✕</button>
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.8, marginBottom: 8 }}>
                {Object.entries(by).map(([p, n], i) => <span key={p}>{i > 0 && ' · '}{n} → <b>{procName(p)}</b></span>)}
              </div>
              {nd.length > 0 && (
                <div className="ra-warn">{nd.length} of {selected.length} {nd.length === 1 ? 'has' : 'have'} <b>no planned date</b> — add it later in Date Calculator.</div>
              )}
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12, maxHeight: 120, overflow: 'auto' }}>
                {selected.map(b => b.batch_id).join(', ')}
              </div>
              <div className="ra-h">Where do they go?</div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <button className="primary" style={{ flex: 1, padding: 10 }} onClick={() => doSend(true)} disabled={sending}>{sending ? 'Sending…' : '🚀 FMS + Greige Open'}</button>
                <button style={{ flex: 1, padding: 10 }} onClick={() => doSend(false)} disabled={sending}>🚀 FMS only</button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                FMS only → they can still be sent to Greige Open later, from the tab “Sent · not in Greige Open”.
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button onClick={() => setConfirmSend(false)} disabled={sending}>Cancel</button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
