'use client'
// A supervisor's page: the orders given to this supervisor, by what is still
// to do (To confirm · Waiting to split · In production · On hold), and the
// Repair Queue (repair batches that need a new route + machine).
import { SubProdCell } from '@/components/SubProd'
import React, { use, useEffect, useState, useMemo, useRef } from 'react'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import { useRouter } from 'next/navigation'
import RouteAssignment from './RouteAssignment'
import { useSupervisorFilter } from '@/lib/permissions'
import { AccessDenied } from '@/lib/AccessDenied'
import { useIsMobile } from '@/lib/useIsMobile'
import MobileSupervisorSheet from '@/components/MobileSupervisorSheet'
import RecordGrid, { RGCol, useProcessNames, rgBtn } from '@/components/RecordGrid'
import { usePageEdit } from '@/components/PageGuard'
import { supColor } from '@/lib/supervisorColors'

type Stage = 'toconfirm' | 'tosplit' | 'inprod' | 'hold'
const GONE = ['reprocessed', 'written-off', 'cancelled']   // batches that no longer count for the order

export default function SupervisorDetailPage({ params }: { params: Promise<{ name: string }> }) {
  const { name: supervisorSlug } = use(params)
  const router = useRouter()
  const supervisorFilter = useSupervisorFilter()
  const { canEdit } = usePageEdit()
  const procNames = useProcessNames()
  // supervisorSlug is either a supervisor ID (new) or a name slug (legacy)
  const decodedSlug = decodeURIComponent(supervisorSlug)

  const [tab, setTab] = useState('all')
  const firstLoad = useRef(true)
  const [mobileTab, setMobileTab] = useState('inbox')
  const [orders, setOrders] = useState<any[]>([])
  const [batchesByOrder, setBatchesByOrder] = useState<Record<string, any[]>>({})
  const [faultyBatches, setFaultyBatches] = useState<any[]>([])
  const [fullSupervisorName, setFullSupervisorName] = useState('')
  const [supNotFound, setSupNotFound] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)   // order whose confirmed route is being edited
  // latest Lab / Greige recheck of each order: '<order id>:lab' / '<order id>:greige'
  const [rechecks, setRechecks] = useState<Record<string, any>>({})
  const [askRecheck, setAskRecheck] = useState<{ order: any; kind: 'lab' | 'greige' } | null>(null)
  const [askReason, setAskReason] = useState('')
  const [askSaving, setAskSaving] = useState(false)

  // Repair Queue modals
  const [repairSplitModal,    setRepairSplitModal]    = useState<any>(null)
  const [repairSplitParts,    setRepairSplitParts]    = useState<any[]>([])
  const [repairAssignModal,   setRepairAssignModal]   = useState<any>(null)
  const [repairSaving,        setRepairSaving]        = useState(false)
  const isMobile = useIsMobile()
  const [mobileSearch, setMobileSearch] = useState('')
  const [repairToast,         setRepairToast]         = useState('')
  const [supervisorsList,     setSupervisorsList]     = useState<any[]>([])
  const [machinesList,        setMachinesList]        = useState<any[]>([])

  useEffect(() => { firstLoad.current = true; loadData() }, [decodedSlug]) // eslint-disable-line react-hooks/exhaustive-deps

  const isHold = (o: any) => o.status === 'hold' || o.holdApproval === 'Hold'

  const loadData = async () => {
    try {
      // Resolve supervisor name/id
      const supRes = await fetch('/api/supervisors', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ ok: false }))
      if (!supRes.ok) { alert('Could not load supervisors: ' + (supRes.error || 'network error') + ' — refresh the page.'); return }
      const supervisors: any[] = supRes.data || []
      // exact id, else exact name (case / spaces ignored) — "Raj" no longer
      // opens "Rajesh"; nothing found → a "not found" screen, not a broken query
      const want = decodedSlug.trim().toLowerCase()
      const sup = supervisors.find((s: any) => s.id === decodedSlug)
        || supervisors.find((s: any) => String(s.name || '').trim().toLowerCase() === want)
      if (!sup) { setSupNotFound(true); setFullSupervisorName(decodedSlug); return }
      setSupNotFound(false)
      const resolvedName = sup.name, resolvedId = sup.id
      setFullSupervisorName(resolvedName)
      setSupervisorsList(supervisors)

      const j = (url: string) => fetch(url, { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] }))
      const [ordersRes, batchRes, repairApiRes, machListRes, recheckRes] = await Promise.all([
        j(`/api/orders?supervisor_id=${resolvedId}`),
        j('/api/batches?fields=light'),          // where each order's batches are (Status column, route lock)
        j('/api/repair-assign'),
        j('/api/machines'),
        j('/api/rechecks'),
      ])
      const rc: Record<string, any> = {}
      for (const r of (recheckRes.data || []) as any[]) { const k = r.order_id + ':' + r.kind; if (!rc[k]) rc[k] = r }   // newest first
      setRechecks(rc)

      const mappedOrders = (ordersRes.data || []).map((o: any) => ({
        ...o,
        subParty:      o.sub_party,
        salesPerson:   o.sales_person,
        labNo:         o.lab_no,
        lotNo:         o.lot_no,
        challanNo:     o.challan_no,
        qtyKg:         o.qty_kg,
        qtyMtr:        o.qty_mtr,
        noOfTaka:      o.no_of_taka,
        typeOfFinish:  o.type_of_finish,
        typeOfPacking: o.type_of_packing,
        orderNumber:   o.order_number,
        holdApproval:  o.hold_approval,
        holdReason:          o.hold_reason,
        supervisor:          resolvedName,
        timestamp:           o.created_at,
        supervisorConfirmed: o.supervisor_confirmed,
        processRoute:        o.process_route,
        labRecheck:          !!o.lab_recheck,
        labRecheckAt:        o.lab_recheck_at,
        labReceive:          !!o.lab_receive,
        labReceiveAt:        o.lab_receive_at,
        greigeCheck:         !!o.greige_check,
        greigeCheckAt:       o.greige_check_at,
        greigeRecheckFailReason: o.greige_recheck_fail_reason,
      }))
      setOrders(mappedOrders)
      setMachinesList(machListRes.data || [])

      const mine = new Set(mappedOrders.map((o: any) => o.id))
      const byOrder: Record<string, any[]> = {}
      for (const b of (batchRes.data || []) as any[]) {
        if (!mine.has(b.order_id) || GONE.includes(b.status)) continue
        ;(byOrder[b.order_id] ||= []).push(b)
      }
      setBatchesByOrder(byOrder)

      // Repair batches of this supervisor: to assign (pending) and assigned, waiting to be split (In Repair)
      const allRepairs: any[] = (repairApiRes.data || []).filter((r: any) => mine.has(r.order_id) || r.supervisor_id === resolvedId)
      setFaultyBatches(allRepairs)

      // first load: open on what needs this supervisor
      if (firstLoad.current) {
        firstLoad.current = false
        const live = mappedOrders.filter((o: any) => o.status !== 'done' && o.status !== 'cancelled')
        const toConfirm = live.some((o: any) => !isHold(o) && !(byOrder[o.id] || []).length && !o.supervisorConfirmed)
        setTab(toConfirm ? 'toconfirm' : allRepairs.some((r: any) => r.ro_status !== 'In Repair') ? 'repair' : 'all')
      }
    } catch (err) {
      console.error('loadData error:', err)
    }
  }
  useAutoRefresh(() => loadData())   // Factory Settings interval, plus when the tab comes back

  // The three ticks go through /api/rechecks:
  //   Lab recheck / Greige recheck ticked → a box asks why, and the recheck is sent to the Lab / Greige page
  //   unticked → the recheck is taken back (only while it is not answered)
  //   Lab receive → ticked by hand here, or by the Lab when it finishes the recheck
  const recheckPost = async (body: any) => {
    const res = await fetch('/api/rechecks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return false }
    await loadData()
    return true
  }
  const toggleCheck = async (orderId: string, field: string, checked: boolean) => {
    const o = orders.find(x => x.id === orderId)
    if (!o) return
    if (field === 'labReceive') { await recheckPost({ action: 'receive', order_id: orderId, on: checked }); return }
    const kind = field === 'labRecheck' ? 'lab' : field === 'greigeCheck' ? 'greige' : ''
    if (!kind) return
    if (checked) { setAskReason(''); setAskRecheck({ order: o, kind }); return }
    const rc = rechecks[orderId + ':' + kind]
    const name = kind === 'lab' ? 'The Lab' : 'Greige'
    if (rc?.status === 'done') { alert(`${name} has already answered this recheck — the tick stays.`); return }
    let note = ''
    if (rc?.status === 'fail') { note = (prompt('Greige answered Fail. Why is the recheck removed?') || '').trim(); if (!note) return }
    else if (!confirm(`Remove the ${kind === 'lab' ? 'Lab' : 'Greige'} recheck on ${o.orderNumber}?`)) return
    await recheckPost({ action: 'withdraw', order_id: orderId, kind, note })
  }
  const sendRecheck = async () => {
    if (!askRecheck) return
    if (!askReason.trim()) { alert('Write why the recheck is needed.'); return }
    setAskSaving(true)
    try {
      if (await recheckPost({ action: 'ask', order_id: askRecheck.order.id, kind: askRecheck.kind, reason: askReason.trim() })) setAskRecheck(null)
    } finally { setAskSaving(false) }
  }
  // why this order's route box is closed ('' = open)
  const blockOf = (o: any): string => {
    const g = rechecks[o.id + ':greige']
    if (o.labRecheck && !o.labReceive) return 'Lab recheck pending — the route opens when the Lab answers'
    if (o.greigeCheck && g?.status === 'open') return 'Greige recheck pending — the route opens when Greige answers'
    if (o.greigeCheck && g?.status === 'fail') return 'Greige recheck failed — opens when Greige marks it OK'
    return ''
  }

  const formatDateTime = (dateStr: string) => {
    if (!dateStr) return '-'
    const date = new Date(dateStr)
    const day = String(date.getDate()).padStart(2, '0')
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const year = date.getFullYear()
    const hours = String(date.getHours()).padStart(2, '0')
    const minutes = String(date.getMinutes()).padStart(2, '0')
    return `${day}/${month}/${year} ${hours}:${minutes}`
  }
  const shortDT = (d: string) => { const s = formatDateTime(d); return s === '-' ? '' : s.slice(0, 5) + ' ' + s.slice(11) }
  const ddmmyyyy = (iso: any) => { const s = String(iso || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '' }

  // ── Repair toast ─────────────────────────────────────────────────────────
  const showRepairToast = (msg: string) => {
    setRepairToast(msg)
    setTimeout(() => setRepairToast(''), 3500)
  }

  // DYE26-0001-B1-R → DYE26-0001-B1-R-S1, DYE26-0001-B1-R-S2...
  const getRepairSplitId = (baseBatchId: string, splitIdx: number) => `${baseBatchId}-S${splitIdx}`  // matches server numbering (part 2 → -S1)

  const openRepairSplitModal = (batch: any) => {
    const totalKg  = parseFloat(batch.kg)  || 0
    const totalMtr = parseFloat(batch.qty_mtr) || 0
    const totalTaka= parseInt(batch.no_of_taka) || 0
    setRepairSplitModal(batch)
    setRepairSplitParts([
      { kg: totalKg / 2, mtr: Math.round(totalMtr / 2), taka: Math.round(totalTaka / 2), machine_id: batch.machine_id || '' },
      { kg: totalKg / 2, mtr: Math.round(totalMtr / 2), taka: Math.round(totalTaka / 2), machine_id: batch.machine_id || '' },
    ])
  }

  // ── Full split for repair batch (server-side: /api/repairing-orders) ──────
  const doRepairFullSplit = async (batch: any) => {
    if (!batch.process_route?.length) { alert('Assign process route first.'); return }
    if (!batch.repair_id) { alert('Repair order not linked. Refresh and try again.'); return }
    if (!confirm(`Full split ${batch.batch_id} as single batch?`)) return
    setRepairSaving(true)
    try {
      const res = await fetch('/api/repairing-orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'full_split', id: batch.repair_id, process_route: batch.process_route })
      }).then(r => r.json())
      if (!res.ok) { alert('Error: ' + res.error); return }
      showRepairToast(`✓ ${batch.batch_id} ready as single batch`)
      loadData()
    } finally { setRepairSaving(false) }
  }

  // ── Save repair splits (server validates total + creates -S1, -S2 …) ──────
  const saveRepairSplits = async () => {
    if (!repairSplitModal) return
    const totalNewKg = repairSplitParts.reduce((s, p) => s + (parseFloat(p.kg) || 0), 0)
    if (totalNewKg <= 0) { alert('Enter batch quantities.'); return }
    if (!repairSplitModal.repair_id) { alert('Repair order not linked. Refresh and try again.'); return }
    if (!repairSplitModal.process_route?.length) { alert('Assign process route first.'); return }
    setRepairSaving(true)
    try {
      const baseMachineId = repairSplitModal.machine_id || null
      const res = await fetch('/api/repairing-orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'split', id: repairSplitModal.repair_id,
          process_route: repairSplitModal.process_route,
          parts: repairSplitParts.map(p => ({
            kg: parseFloat(p.kg) || 0, mtr: parseFloat(p.mtr) || 0, taka: parseInt(p.taka) || 0,
            machine_id: p.machine_id || baseMachineId,
          })),
        })
      }).then(r => r.json())
      if (!res.ok) { alert('Error: ' + res.error); return }
      showRepairToast(`✓ Split into ${res.batches?.length || repairSplitParts.length} batches`)
      setRepairSplitModal(null)
      setRepairSplitParts([])
      loadData()
    } finally { setRepairSaving(false) }
  }

  // ── Reassign repair batch to different supervisor ─────────────────────────
  const doRepairReassign = async (supervisorName: string) => {
    if (!supervisorName || !repairAssignModal) return
    const sup = supervisorsList.find((s: any) => s.name === supervisorName)
    if (!sup) { alert('Supervisor not found.'); return }
    setRepairSaving(true)
    try {
      const res = await fetch('/api/batches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update', id: repairAssignModal.id, supervisor_id: sup.id })
      }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!res.ok) { alert('Not reassigned: ' + (res.error || 'Unknown error')); return }
      showRepairToast(`✓ Reassigned to ${supervisorName}`)
      setRepairAssignModal(null)
      loadData()
    } finally { setRepairSaving(false) }
  }

  // the same colour as this supervisor's card on the Supervisors page
  const color = supColor(fullSupervisorName, supervisorsList.map((s: any) => s.name))

  // Orders that still need the supervisor: everything except done / cancelled
  const inboxOrders = useMemo(() => orders.filter(o => o.status !== 'done' && o.status !== 'cancelled').map(o => ({ ...o, recheckBlock: blockOf(o) })), [orders, rechecks])   // eslint-disable-line react-hooks/exhaustive-deps

  // where each order stands — for the tabs and the Status column
  const info = useMemo(() => {
    const m: Record<string, { stage: Stage; label: string; line: string; lock: string }> = {}
    for (const o of inboxOrders) {
      const bs = batchesByOrder[o.id] || []
      const done = bs.filter(b => b.is_done || b.status === 'done')
      const running = bs.filter(b => !done.includes(b) && b.current_process)
      const first = done[0] || bs.find(b => b.status === 'in-process' || b.current_process)
      const lock = !first ? '' : (done.includes(first) ? `batch ${first.batch_id} is completed` : `batch ${first.batch_id} is in process`)
      const n = bs.length, s = n === 1 ? '' : 'es'
      let stage: Stage, label: string, line: string
      if (isHold(o)) { stage = 'hold'; label = 'On hold'; line = o.holdReason || o.hold_note || (n ? `${n} batch${s}` : 'not split yet') }
      else if (n) {
        stage = 'inprod'; label = 'In production'
        const at = [...new Set(running.map(b => procNames[b.current_process] || b.current_process))].join(', ')
        line = running.length ? `${running.length} of ${n} batch${s} running — ${at}${done.length ? ` · ${done.length} done` : ''}`
          : done.length === n ? `all ${n} batch${s} done`
          : done.length ? `${done.length} of ${n} batch${s} done · the rest not sent yet`
          : `split into ${n} batch${s} — not sent yet`
      }
      else if (o.supervisorConfirmed) { stage = 'tosplit'; label = 'Waiting to split'; line = 'route confirmed — no batches yet' }
      else { stage = 'toconfirm'; label = 'To confirm'
        line = !o.recheckBlock ? 'route and machine not picked' : o.recheckBlock.startsWith('Lab') ? 'waiting for Lab recheck'
          : o.recheckBlock.includes('failed') ? 'Greige recheck failed' : 'waiting for Greige recheck' }
      m[o.id] = { stage, label, line, lock }
    }
    return m
  }, [inboxOrders, batchesByOrder, procNames])   // eslint-disable-line react-hooks/exhaustive-deps

  const count = (st: Stage) => inboxOrders.filter(o => info[o.id]?.stage === st).length
  const repairsToAssign = faultyBatches.filter(r => r.ro_status !== 'In Repair').length
  const repairRows = useMemo(() => [...faultyBatches].sort((a, b) => Number(a.ro_status === 'In Repair') - Number(b.ro_status === 'In Repair')), [faultyBatches])

  // Guard: if user is restricted to a specific supervisor and this page is for a different one, deny access
  if (supNotFound) {
    return (
      <div className="content">
        <div className="card" style={{ textAlign: 'center', padding: '60px 20px' }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>🔍</div>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Supervisor not found</div>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>No supervisor called "{decodedSlug}". Pick one from the Supervisors menu.</div>
        </div>
      </div>
    )
  }

  if (supervisorFilter && fullSupervisorName &&
    supervisorFilter.toLowerCase() !== fullSupervisorName.toLowerCase()) {
    return <AccessDenied pageName={`Supervisor — ${fullSupervisorName}`} />
  }

  const modals = (<>
      {/* Ask the Lab / Greige to recheck (a tick was clicked) */}
      {askRecheck && (
        <div className="modal-overlay" onClick={() => !askSaving && setAskRecheck(null)}>
          <div className="modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Ask {askRecheck.kind === 'lab' ? 'the Lab' : 'Greige'} to recheck — {askRecheck.order.orderNumber}</span>
              <button className="small" onClick={() => setAskRecheck(null)}>✕</button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
              {[askRecheck.order.party, askRecheck.order.color, askRecheck.kind === 'lab' ? `Lab no. ${askRecheck.order.labNo || '-'}` : `Lot ${askRecheck.order.lotNo || '-'}`, `${askRecheck.order.qtyKg ?? '-'} kg`].filter(Boolean).join(' · ')}
            </div>
            <div className="form-group" style={{ marginBottom: 12 }}>
              <label>Why? ({askRecheck.kind === 'lab' ? 'the Lab' : 'Greige'} sees this)</label>
              <textarea autoFocus rows={3} value={askReason} onChange={e => setAskReason(e.target.value)} style={{ width: '100%' }} />
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 10 }}>
              It shows on {askRecheck.kind === 'lab' ? 'Lab → InHouse Recheck' : 'Greige → Greige Recheck'}. Until it is answered, this order's route can't be confirmed.
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="primary" onClick={sendRecheck} disabled={askSaving}>{askSaving ? 'Sending…' : `Send to ${askRecheck.kind === 'lab' ? 'Lab' : 'Greige'}`}</button>
              <button onClick={() => setAskRecheck(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Repair toast */}
      {repairToast && (
        <div style={{ position:'fixed', bottom:24, right:24, zIndex:9999,
          background:'var(--success)', color:'white', borderRadius:8,
          padding:'10px 18px', fontSize:13, fontWeight:600,
          boxShadow:'0 4px 16px rgba(0,0,0,0.15)' }}>
          {repairToast}
        </div>
      )}

      {/* Repair Split Modal */}
      {repairSplitModal && (
        <div className="modal-overlay" onClick={() => setRepairSplitModal(null)}>
          <div className="modal" style={{ maxWidth:600 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">✂ Split Repair Batch — {repairSplitModal.batch_id}</span>
              <button className="small" onClick={() => setRepairSplitModal(null)}>✕</button>
            </div>
            <div style={{ background:'#FFF5F5', borderRadius:8, padding:'10px 14px',
              marginBottom:14, fontSize:13, border:'1px solid #FCA5A5' }}>
              <strong style={{ color:'#DC2626' }}>{repairSplitModal.batch_id}</strong>
              <span style={{ marginLeft:8, color:'#374151' }}>
                {repairSplitModal.color} · Total: <strong>{repairSplitModal.kg} Kg</strong>
              </span>
              <div style={{ fontSize:11, color:'#6B7280', marginTop:4 }}>
                Original batch keeps its ID · New splits get -S1, -S2... suffix
              </div>
            </div>
            <table style={{ width:'100%', borderCollapse:'collapse', marginBottom:10 }}>
              <thead>
                <tr style={{ background:'var(--bg-secondary)' }}>
                  {['BATCH ID','KG','MTR','TAKA','MACHINE',''].map(h => (
                    <th key={h} style={{ padding:'6px 8px', fontSize:11, textAlign:'left',
                      borderBottom:'1px solid var(--border-light)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {repairSplitParts.map((part, i) => (
                  <tr key={i} style={{ borderBottom:'1px solid var(--border-light)' }}>
                    <td style={{ padding:'6px 8px', fontSize:12, fontWeight:700, color:'#DC2626' }}>
                      {i === 0 ? repairSplitModal.batch_id : getRepairSplitId(repairSplitModal.batch_id, i)}
                    </td>
                    {(['kg','mtr','taka'] as const).map(f => (
                      <td key={f} style={{ padding:'6px 8px' }}>
                        <input type="number" value={part[f]}
                          onChange={e => setRepairSplitParts(p => p.map((b,j) => j===i?{...b,[f]:e.target.value}:b))}
                          style={{ width:75, padding:'4px 6px', fontSize:12,
                            border:'1px solid var(--border-medium)', borderRadius:4 }} />
                      </td>
                    ))}
                    <td style={{ padding:'6px 8px' }}>
                      <select value={part.machine_id||''}
                        onChange={e => setRepairSplitParts(p => p.map((b,j) => j===i?{...b,machine_id:e.target.value}:b))}
                        style={{ padding:'4px 8px', fontSize:11, border:'1px solid var(--border-medium)',
                          borderRadius:4, minWidth:120 }}>
                        <option value="">— Machine —</option>
                        {machinesList.map((m:any) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </select>
                    </td>
                    <td style={{ padding:'6px 8px' }}>
                      {repairSplitParts.length > 2 && (
                        <button className="xs danger"
                          onClick={() => setRepairSplitParts(p => p.filter((_,j) => j!==i))}>✕</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display:'flex', gap:8, marginBottom:14 }}>
              <button className="small"
                onClick={() => setRepairSplitParts(p => [...p, { kg:0, mtr:0, taka:0, machine_id:repairSplitModal.machine_id||'' }])}>
                ➕ Add Batch
              </button>
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <button className="primary" onClick={saveRepairSplits} disabled={repairSaving}>
                {repairSaving ? 'Saving…' : '✓ Save Splits'}
              </button>
              <button onClick={() => setRepairSplitModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Repair Reassign Modal */}
      {repairAssignModal && (
        <div className="modal-overlay" onClick={() => setRepairAssignModal(null)}>
          <div className="modal" style={{ maxWidth:440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">👤 Reassign — {repairAssignModal.batch_id}</span>
              <button className="small" onClick={() => setRepairAssignModal(null)}>✕</button>
            </div>
            <div style={{ background:'var(--bg-secondary)', borderRadius:8,
              padding:'10px 14px', marginBottom:14, fontSize:13 }}>
              <strong>{repairAssignModal.batch_id}</strong>
              <span style={{ marginLeft:8, color:'var(--text-secondary)' }}>
                {repairAssignModal.party} · {repairAssignModal.color} · {repairAssignModal.repair_kg} Kg
              </span>
              <div style={{ fontSize:11, color:'#6B7280', marginTop:4 }}>
                Current: {repairAssignModal.supervisor_name || 'Unassigned'}
              </div>
            </div>
            <RepairReassignPicker
              supervisors={supervisorsList}
              current={repairAssignModal.supervisor_name}
              onAssign={doRepairReassign}
              onClose={() => setRepairAssignModal(null)}
              saving={repairSaving}
            />
          </div>
        </div>
      )}
  </>)

  // ── Phone: card layout (components/MobileSupervisorSheet.tsx)
  if (isMobile) {
    return (
      <>
        <MobileSupervisorSheet name={fullSupervisorName || decodedSlug.toUpperCase()} color={String(color)} tab={mobileTab} setTab={setMobileTab}
          stats={{ inbox: inboxOrders.length, faulty: faultyBatches.length }}
          orders={inboxOrders} repairs={faultyBatches} search={mobileSearch} setSearch={setMobileSearch}
          onToggle={toggleCheck} onUpdate={loadData} fmt={formatDateTime} repairSaving={repairSaving}
          onRepairSplit={openRepairSplitModal} onRepairFullSplit={doRepairFullSplit} onRepairReassign={r => setRepairAssignModal(r)} />
        {modals}
      </>
    )
  }

  // ── Desktop ──────────────────────────────────────────────────────────────
  const machineName = (id: any) => machinesList.find((m: any) => m.id === id)?.name
  const machinesOf = (o: any): string[] => {
    const names: string[] = []
    for (const ids of Object.values(o.process_machines || {}) as any[])
      for (const mid of (Array.isArray(ids) ? ids : [])) { const n = machineName(mid); if (n && !names.includes(n)) names.push(n) }
    if (!names.length && o.machine_id) { const n = machineName(o.machine_id); if (n) names.push(n) }
    return names
  }
  const routeOf = (o: any): string[] => Array.isArray(o.process_route) ? o.process_route : []
  const nil = <span className="ord-nil">—</span>
  const txt = (v: any) => (v === null || v === undefined || v === '') ? nil : v

  // the small line under a tick: where its recheck stands  → [text, colour, hover text]
  const rcNote = (o: any, field: string): [string, string, string] | null => {
    const lab = rechecks[o.id + ':lab'], gr = rechecks[o.id + ':greige']
    if (field === 'labRecheck' && o.labRecheck && lab)
      return lab.status === 'open' ? ['waiting for Lab', '#B45309', lab.reason || ''] : lab.status === 'done' ? ['✓ Lab done', '#047857', lab.result || ''] : null
    if (field === 'labReceive' && o.labReceive && lab?.status === 'done' && lab.result !== 'Received by the supervisor')
      return ['auto · by Lab', '#047857', lab.result || '']
    if (field === 'greigeCheck' && o.greigeCheck && gr)
      return gr.status === 'open' ? ['waiting for Greige', '#B45309', gr.reason || '']
        : gr.status === 'fail' ? ['✗ Fail ' + shortDT(gr.answered_at).slice(6), '#DC2626', gr.result || '']
        : gr.status === 'done' ? ['✓ Greige OK', '#047857', gr.result || ''] : null
    return null
  }
  const tick = (field: 'labRecheck' | 'labReceive' | 'greigeCheck') => (o: any) => (
    <div style={{ textAlign: 'center' }}>
      {canEdit
        ? <input type="checkbox" checked={!!o[field]} onChange={e => toggleCheck(o.id, field, e.target.checked)} style={{ width: 16, height: 16, cursor: 'pointer', accentColor: color }} />
        : (o[field] ? <b style={{ color: '#16A34A' }}>✓</b> : nil)}
      {o[field] && o[field + 'At'] && <div className="ord-tiny" style={{ whiteSpace: 'nowrap' }} title={formatDateTime(o[field + 'At'])}>{shortDT(o[field + 'At'])}</div>}
      {(() => { const n = rcNote(o, field); return n && <div title={n[2] || ''} style={{ fontSize: 10, fontWeight: 700, color: n[1], whiteSpace: 'nowrap' }}>{n[0]}</div> })()}
    </div>
  )
  const tickText = (field: string) => (o: any) => o[field] ? 'yes ' + formatDateTime(o[field + 'At']) : 'no'

  const routeCell = (o: any) => {
    const route = routeOf(o)
    const confirmed = !!o.supervisorConfirmed && route.length > 0
    // the route + machine box: to confirm a new order, or while a confirmed route is being edited
    if (canEdit && (!confirmed || editing === o.id))
      return <RouteAssignment order={o} startEdit={editing === o.id} onUpdate={() => { setEditing(null); loadData() }} />
    if (!confirmed) return <span className="ord-tiny">not confirmed yet</span>
    const ms = machinesOf(o), lock = info[o.id]?.lock
    return (
      <div>
        <span style={{ color: '#2563EB', fontWeight: 600, fontSize: 12 }}>{route.join('/')}</span>
        {ms.length > 0 && <div className="ord-tiny">Machine{ms.length > 1 ? 's' : ''}: <b>{ms.join(' · ')}</b></div>}
        {lock ? <div className="ord-tiny">🔒 locked — {lock}</div>
          : canEdit && <button className="edit-only" onClick={() => setEditing(o.id)} style={{ ...rgBtn('grey'), marginTop: 3, borderColor: '#D97706', color: '#92400E', background: '#FFFBEB' }}>✏ Edit route &amp; machine</button>}
      </div>
    )
  }

  const stageClass: Record<Stage, string> = { toconfirm: 'bad', tosplit: 'wait', inprod: 'run', hold: 'grey' }
  const orderCols: RGCol[] = [
    { key: 'timestamp', label: 'Received', width: 96, text: o => formatDateTime(o.timestamp),
      render: o => <span style={{ color: 'var(--text-tertiary)', fontSize: 11, whiteSpace: 'nowrap' }} title={formatDateTime(o.timestamp)}>{shortDT(o.timestamp) || '-'}</span> },
    { key: 'orderNumber', label: 'Order', width: 132, text: o => `${o.orderNumber || ''} ${o.party || ''}`,
      render: o => <div><b style={{ color: 'var(--accent)' }}>{o.orderNumber || '-'}</b>{o.high_priority && <span title="High priority" style={{ color: '#DC2626', marginLeft: 5 }}>⚑</span>}
        <div className="ord-tiny">{o.party || ''}</div></div> },
    { key: 'party', label: 'Party', width: 150, hidden: true, render: o => txt(o.party) },
    { key: 'subParty', label: 'Sub party', width: 120, hidden: true, render: o => txt(o.subParty) },
    { key: 'salesPerson', label: 'Sales person', width: 120, hidden: true, render: o => txt(o.salesPerson) },
    { key: 'article', label: 'Article', width: 170, render: o => txt(o.article) },
    { key: 'blend', label: 'Blend', width: 110, hidden: true, render: o => txt(o.blend) },
    { key: 'width', label: 'Width', width: 80, hidden: true, render: o => txt(o.width) },
    { key: 'gsm', label: 'GSM', width: 70, hidden: true, render: o => txt(o.gsm) },
    { key: 'color', label: 'Colour', width: 130, render: o => o.color ? <b>{o.color}</b> : nil },
    { key: 'labNo', label: 'Lab no.', width: 100, hidden: true, render: o => txt(o.labNo) },
    { key: 'lotNo', label: 'Lot no.', width: 100, hidden: true, render: o => txt(o.lotNo) },
    { key: 'challanNo', label: 'Challan', width: 100, hidden: true, render: o => txt(o.challanNo) },
    { key: 'qtyKg', label: 'Kg', width: 80, num: true, render: o => o.qtyKg ? <b>{o.qtyKg}</b> : nil },
    { key: 'qtyMtr', label: 'Mtr', width: 80, num: true, hidden: true, render: o => txt(o.qtyMtr) },
    { key: 'noOfTaka', label: 'Taka', width: 66, num: true, hidden: true, render: o => txt(o.noOfTaka) },
    { key: 'typeOfFinish', label: 'Finish', width: 110, hidden: true, render: o => txt(o.typeOfFinish) },
    { key: 'typeOfPacking', label: 'Packing', width: 110, hidden: true, render: o => txt(o.typeOfPacking) },
    { key: 'remarks', label: 'Remarks', width: 200, hidden: true, render: o => txt(o.remarks) },
    { key: 'holdApproval', label: 'Hold / approval', width: 110, hidden: true, text: o => o.holdApproval || '',
      render: o => o.holdApproval === 'Hold' ? <span className="spl-stg bad">Hold</span> : txt(o.holdApproval) },
    { key: 'holdReason', label: 'Hold remark', width: 200, hidden: true, render: o => txt(o.holdReason) },
    { key: 'supervisor', label: 'Supervisor', width: 120, hidden: true, render: o => txt(o.supervisor) },
    { key: 'labRecheck', label: 'Lab recheck', width: 98, text: tickText('labRecheck'), render: tick('labRecheck') },
    { key: 'labRecheckAt', label: 'Lab recheck time', width: 130, hidden: true, text: o => formatDateTime(o.labRecheckAt), render: o => o.labRecheckAt ? formatDateTime(o.labRecheckAt) : nil },
    { key: 'labReceive', label: 'Lab receive', width: 98, text: tickText('labReceive'), render: tick('labReceive') },
    { key: 'labReceiveAt', label: 'Lab receive time', width: 130, hidden: true, text: o => formatDateTime(o.labReceiveAt), render: o => o.labReceiveAt ? formatDateTime(o.labReceiveAt) : nil },
    { key: 'greigeCheck', label: 'Greige recheck', width: 116, text: tickText('greigeCheck'), render: tick('greigeCheck') },
    { key: 'greigeCheckAt', label: 'Greige recheck time', width: 130, hidden: true, text: o => formatDateTime(o.greigeCheckAt), render: o => o.greigeCheckAt ? formatDateTime(o.greigeCheckAt) : nil },
    { key: 'greigeRecheckFailReason', label: 'Greige check remark', width: 200, hidden: true,
      text: o => o.greigeRecheckFailReason || rechecks[o.id + ':greige']?.result || '',
      render: o => { const g = rechecks[o.id + ':greige']
        if (o.greigeRecheckFailReason) return <div><span style={{ color: '#DC2626', fontWeight: 600 }}>{o.greigeRecheckFailReason}</span>{g?.status === 'fail' && <div className="ord-tiny">Greige · {shortDT(g.answered_at)}</div>}</div>
        return o.greigeCheck && g?.status === 'done' && g.result ? <div>{g.result}<div className="ord-tiny">Greige OK · {shortDT(g.answered_at)}</div></div> : nil } },
    { key: 'routeMachine', label: 'Route & machines', width: 600, text: o => `${routeOf(o).join('/')} ${machinesOf(o).join(' ')}`, render: routeCell },
    { key: 'dispatch', label: 'Dispatch', width: 110, text: o => ddmmyyyy(o.planned_dates?.Dispatch),
      render: o => { const d = ddmmyyyy(o.planned_dates?.Dispatch)
        return d ? <b style={{ color: '#B45309' }} title="Planned dispatch date — from the Date Calculator">{d}</b>
          : info[o.id]?.stage === 'inprod' ? <span className="spl-stg bad" title="No planned dates yet — generate them in the Date Calculator">⚠ No date</span> : nil } },
    { key: 'status', label: 'Status', width: 220, text: o => `${info[o.id]?.label || ''} ${info[o.id]?.line || ''}`,
      render: o => { const i = info[o.id]; if (!i) return nil
        return <div><span className={'spl-stg ' + stageClass[i.stage]}>{i.label}</span><div className="ord-tiny">{i.line}</div></div> } },
  ]

  const tag = (text: string, purple: boolean, amber = false) => (
    <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 4,
      background: purple ? '#F3E8FF' : amber ? '#FEF3C7' : '#FEE2E2', color: purple ? '#7C3AED' : amber ? '#D97706' : '#DC2626' }}>{text}</span>)
  const repairCols: RGCol[] = [
    { key: 'batch_id', label: 'Batch #', width: 170, render: r => <b style={{ color: '#DC2626' }}>{r.batch_id || '-'}</b> },
    { key: 'sub_prod_no', label: 'Sub prod no.', width: 120, render: r => <SubProdCell value={r.sub_prod_no} /> },
    { key: 'order_number', label: 'Order #', width: 110, render: r => <b style={{ color: 'var(--accent)' }}>{r.order_number || '-'}</b> },
    { key: 'party', label: 'Party', width: 130 },
    { key: 'sub_party', label: 'Sub party', width: 120, hidden: true },
    { key: 'sales_person', label: 'Sales person', width: 120, hidden: true },
    { key: 'article', label: 'Article', width: 170 },
    { key: 'blend', label: 'Blend', width: 110, hidden: true },
    { key: 'width', label: 'Width', width: 80, hidden: true },
    { key: 'gsm', label: 'GSM', width: 70, hidden: true },
    { key: 'color', label: 'Colour', width: 140, render: r => <b>{r.color || '-'}</b> },
    { key: 'lab_no', label: 'Lab no.', width: 100, hidden: true },
    { key: 'lot_no', label: 'Lot no.', width: 100, hidden: true },
    { key: 'challan_no', label: 'Challan no.', width: 100, hidden: true },
    { key: 'kg', label: 'Qty (kg)', width: 90, num: true, hidden: true },
    { key: 'qty_mtr', label: 'Qty (mtr)', width: 90, num: true, hidden: true },
    { key: 'no_of_taka', label: 'Taka', width: 70, num: true, hidden: true },
    { key: 'type_of_finish', label: 'Finish', width: 110, hidden: true },
    { key: 'type_of_packing', label: 'Packing', width: 110, hidden: true },
    { key: 'remarks', label: 'Remarks', width: 180, hidden: true },
    { key: 'repair_kg', label: 'Repair kg', width: 90, num: true, text: r => String(r.repair_kg || r.kg || 0), render: r => <b style={{ color: '#DC2626' }}>{r.repair_kg || r.kg || 0}</b> },
    { key: 'repair_mtr', label: 'Repair mtr', width: 90, num: true, hidden: true },
    { key: 'repair_taka', label: 'Repair taka', width: 90, num: true, hidden: true },
    { key: 'source_type', label: 'Source', width: 86, text: r => r.source_type || 'faulty', render: r => tag(r.source_type || 'faulty', r.source_type === 'fob') },
    { key: 'reprocess_type', label: 'Type', width: 80, text: r => r.reprocess_type || 'full', render: r => tag(r.reprocess_type || 'full', false, true) },
    { key: 'repair_notes', label: 'Notes', width: 180 },
    { key: 'assign', label: 'New route & machine', width: 600, text: r => (r.process_route || []).join('/'),
      render: r => canEdit ? (
        <RouteAssignment
          order={{
            ...r,
            id:                   r.id,
            batch_id:             r.id,
            repair_id:            r.repair_id,
            isRepair:             true,
            // If already assigned → treat as confirmed so Edit button shows
            supervisor_confirmed: r.ro_status === 'In Repair',
            supervisorConfirmed:  r.ro_status === 'In Repair',
            // Pass current route and machine so confirmed view shows correctly
            process_route:        r.process_route || [],
            processRoute:         r.process_route || [],
            machine_id:           r.machine_id    || null,
            machineId:            r.machine_id    || null,
          }}
          onUpdate={loadData}
        />
      ) : ((r.process_route || []).length ? <span style={{ color: '#2563EB', fontWeight: 600 }}>{r.process_route.join('/')}</span> : <span className="ord-tiny">not assigned yet</span>) },
    { key: 'ro_status', label: 'Status', width: 250, text: r => r.ro_status === 'In Repair' ? 'Ready to split' : 'To assign',
      render: r => { const ready = r.ro_status === 'In Repair'
        return <div>
          <span className={'spl-stg ' + (ready ? 'ok' : 'bad')}>{ready ? 'Ready to split' : 'To assign'}</span>
          <div className="ord-tiny">{ready ? 'route + machine assigned' : 'pick the new route + machine first'}</div>
          {canEdit && <div className="edit-only" style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 4 }}>
            {ready && <button style={rgBtn('green')} disabled={repairSaving} onClick={() => openRepairSplitModal(r)}>✂ Split</button>}
            {ready && <button style={rgBtn('blue')} disabled={repairSaving} onClick={() => doRepairFullSplit(r)}>Full split</button>}
            <button style={rgBtn('grey')} disabled={repairSaving} onClick={() => setRepairAssignModal(r)}>👤 Reassign</button>
          </div>}
        </div> } },
  ]

  const isRepair = tab === 'repair'
  const nTo = count('toconfirm'), nSplit = count('tosplit'), nProd = count('inprod'), nHold = count('hold')
  // on the Repair Queue the order tabs show their full counts (and the other way round)
  const fix = (n: number, on: boolean) => on ? { count: n } : {}
  const tabs = [
    { key: 'toconfirm', label: 'To confirm', dot: nTo > 0, match: (o: any) => info[o.id]?.stage === 'toconfirm', ...fix(nTo, isRepair) },
    { key: 'tosplit', label: 'Waiting to split', match: (o: any) => info[o.id]?.stage === 'tosplit', ...fix(nSplit, isRepair) },
    { key: 'inprod', label: 'In production', match: (o: any) => info[o.id]?.stage === 'inprod', ...fix(nProd, isRepair) },
    { key: 'hold', label: 'On hold', match: (o: any) => info[o.id]?.stage === 'hold', ...fix(nHold, isRepair) },
    { key: 'repair', label: 'Repair Queue', dot: repairsToAssign > 0, match: () => isRepair, ...fix(faultyBatches.length, !isRepair) },
    { key: 'all', label: 'All', match: () => !isRepair, ...fix(inboxOrders.length, isRepair) },
  ]

  return (
    <>
      <RecordGrid
        key={isRepair ? 'repair' : 'orders'}
        code={(fullSupervisorName || decodedSlug).trim().charAt(0).toUpperCase() || 'S'} codeRound color={color}
        title={fullSupervisorName || decodedSlug.toUpperCase()}
        subtitle="Supervisor · confirm route + machines for new orders, assign repair batches"
        kpis={[
          { label: 'To confirm', value: nTo, color: nTo ? '#B91C1C' : undefined },
          { label: 'Waiting to split', value: nSplit },
          { label: 'In production', value: nProd },
          { label: 'On hold', value: nHold },
          { label: 'Repairs to assign', value: repairsToAssign, color: repairsToAssign ? '#B91C1C' : undefined },
        ]}
        headerRight={<button className="ord-btn" onClick={() => router.push('/supervisor')}>← All supervisors</button>}
        tabs={tabs} defaultTab="all" tab={tab} onTab={setTab}
        rows={isRepair ? repairRows : inboxOrders}
        columns={isRepair ? repairCols : orderCols}
        idOf={(r: any) => r.id}
        prefPage={isRepair ? 'supervisor-repair' : 'supervisor'}
        searchPlaceholder={isRepair ? 'Search batch, sub prod no, order, party, colour…' : 'Search order, party, article, colour, lab no…'}
        noun={isRepair ? 'repair batch' : 'order'}
        searchFields={isRepair
          ? (r: any) => [r.batch_id, r.sub_prod_no, r.order_number, r.party, r.article, r.color]
          : (o: any) => [o.orderNumber, o.party, o.subParty, o.article, o.color, o.labNo, o.lotNo, o.challanNo]}
        onRefresh={loadData}
        emptyText={isRepair ? '✓ No repair batches waiting.' : 'No orders with this supervisor right now.'}
        legend={isRepair
          ? 'To assign = pick the new route + machine · Ready to split = assigned, split it here or on Repairing Order'
          : 'To confirm = route and machines not confirmed yet · Waiting to split = confirmed, no batches yet · In production = split; the status shows how many batches are running and where · a tick shows its time under it (saved automatically)'}
      />
      {modals}
    </>
  )
}

// ── Repair Reassign Picker ─────────────────────────────────────────────────────
function RepairReassignPicker({ supervisors, current, onAssign, onClose, saving }: any) {
  const [chosen, setChosen] = useState(current || '')
  return (<>
    <div className="form-group" style={{ marginBottom:16 }}>
      <label>Select New Supervisor</label>
      <select value={chosen} onChange={e => setChosen(e.target.value)}>
        <option value="">— Select —</option>
        {supervisors.map((s: any) => <option key={s.id} value={s.name}>{s.name}</option>)}
      </select>
    </div>
    <div style={{ display:'flex', gap:8 }}>
      <button className="primary" onClick={() => onAssign(chosen)} disabled={saving || !chosen}>
        {saving ? 'Saving…' : '✓ Reassign'}
      </button>
      <button onClick={onClose}>Cancel</button>
    </div>
  </>)
}
