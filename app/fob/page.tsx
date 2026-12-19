'use client'
import { SubProdCell } from '@/components/SubProd'
import { getActiveUserRecord, isAdminUser } from '@/lib/permissions'
import { useIsMobile } from '@/lib/useIsMobile'
import MobileRecordCards, { mbtn } from '@/components/MobileRecordCards'
import ReprocessModal from '@/components/ReprocessModal'
import ChoiceReasonModal from '@/components/ChoiceReasonModal'

import React from 'react'
import RecordGrid, { RGCol, useProcessNames, rgBtn } from '@/components/RecordGrid'
import { useEffect, useState, useCallback } from 'react'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'

// fob_records.status values (see lib/recordStatus.ts)
const FOB_STATUS_LABEL: Record<string, string> = {
  all: 'All Status', open: 'Open', sent: 'Sample Sent', repairing: 'In Repair', approved: 'Approved',
}
const FOB_BADGE: Record<string, { bg: string; color: string }> = {
  open:      { bg: 'var(--danger-light)',  color: 'var(--danger)'  },
  sent:      { bg: '#DBEAFE',              color: '#2563EB'        },
  repairing: { bg: '#FEF3C7',              color: '#D97706'        },
  approved:  { bg: 'var(--success-light)', color: 'var(--success)' },
}

function fmtDateTime(d: any) {
  if (!d) return '-'
  try {
    const dt = new Date(d)
    return dt.toLocaleDateString('en-GB') + ' ' + dt.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' })
  } catch { return String(d) }
}

const COLUMNS = [
  { key:'sent_at',          label:'TIMESTAMP',     width:145 },
  { key:'order_number',     label:'ORDER #',        width:120 },
  { key:'batch_id_str',     label:'BATCH #',        width:140 },
  { key:'sub_prod_no',      label:'SUB PROD NO.',   width:120 },
  { key:'party',            label:'PARTY',          width:100 },
  { key:'sub_party',        label:'SUB PARTY',      width:100 },
  { key:'article',          label:'ARTICLE',        width:90  },
  { key:'blend',            label:'BLEND',          width:70  },
  { key:'gsm',              label:'GSM',            width:60  },
  { key:'color',            label:'COLOR',          width:90  },
  { key:'lab_no',           label:'LAB NO.',        width:90  },
  { key:'challan_no',       label:'CHALLAN NO.',    width:100 },
  { key:'kg',               label:'QTY (KG)',       width:80  },
  { key:'qty_mtr',          label:'QTY (MTR)',      width:80  },
  { key:'no_of_taka',       label:'TAKA',           width:60  },
  { key:'type_of_finish',   label:'FINISH',         width:100 },
  { key:'type_of_packing',  label:'PACKING',        width:90  },
  { key:'supervisor',       label:'SUPERVISOR',     width:110 },
  { key:'machine',          label:'MACHINE',        width:150 },
  { key:'process_code',     label:'PROCESS',        width:80  },
  { key:'fob_type',         label:'FOB TYPE',       width:90  },
  { key:'fob_kg',           label:'FOB KG',         width:80  },
  { key:'status',           label:'STATUS',         width:80  },
  { key:'notes',            label:'NOTES',          width:160 },
  { key:'actions',          label:'ACTIONS',        width:110 },
]

export default function FobPage() {
  const [isAdmin, setIsAdmin] = useState(false)
  const isMobile = useIsMobile()
  const procNames = useProcessNames()
  useEffect(() => { setIsAdmin(isAdminUser(getActiveUserRecord())) }, [])
  const [records,     setRecords]     = useState<any[]>([])
  const [loading,     setLoading]     = useState(true)
  const [search,      setSearch]      = useState('')
  const [typeFilter,  setTypeFilter]  = useState<'all'|'dyeing'|'rolling'>('all')
  const [statusFilter,setStatusFilter]= useState('all')
  const [toast,       setToast]       = useState('')
  const [editModal,   setEditModal]   = useState<any>(null)
  const [editData,    setEditData]    = useState<any>({})
  const [saving,         setSaving]        = useState(false)
  const [hiddenCols,     setHiddenCols]    = useState<Set<string>>(new Set())
  const [showColMenu,    setShowColMenu]   = useState(false)
  const [reprocessModal, setReprocessModal] = useState<any>(null)
  // Approved / Reprocess only after the FOB is marked Sent (a 1 Taka FOB whose taka was written off can't be sent — it can still be decided)
  const canDecide = (r: any) => r.status === 'sent' || ((r.status || 'open') === 'open' && r.taka?.status === 'written-off')
  const [rejectModal,    setRejectModal]    = useState<any>(null)   // 1 Taka FOB rejected: full batch or the waiting part
  // a 1 Taka FOB asks first: full batch (taka joined back) or only the waiting part
  const openReprocess = (r: any) => { if (r.fob_kind === 'taka' && r.taka) setRejectModal(r); else setReprocessModal(r) }

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  // silent = auto-refresh: no spinner, the table just updates in place
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const url = typeFilter !== 'all' ? `/api/fob?type=${typeFilter}` : '/api/fob'
      const res = await fetch(url, { cache:'no-store' }).then(r => r.json())
      if (res.ok) setRecords(res.data || [])
    } finally { setLoading(false) }
  }, [typeFilter])

  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load(true))

  const filtered = records.filter(r => {
    if (statusFilter !== 'all' && (r.status || 'open') !== statusFilter) return false
    if (search.trim()) {
      const q = search.toLowerCase()
      return [r.order_number, r.party, r.batch_id_str, r.sub_prod_no, r.color, r.fob_type, r.article]
        .some(v => String(v ?? '').toLowerCase().includes(q))
    }
    return true
  })

  const handleMarkSent = async (id: string) => {
    setSaving(true)
    try {
      const res = await fetch('/api/fob', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_sent', id })
      }).then(r => r.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast('📤 FOB marked as sent')
      load()
    } finally { setSaving(false) }
  }

  const handleFobApproved = async (r: any) => {
    if (!confirm('FOB Approved? Batch will go to next process.')) return
    setSaving(true)
    try {
      const res = await fetch('/api/fob', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'fob_approved', id: r.id,
          batch_id: r.batch_uuid, process_code: r.process_code,
          process_route: r.process_route || []
        })
      }).then(x => x.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast(res.next_process ? `✓ FOB Approved → ${res.next_process}` : '✓ FOB Approved — complete')
      load()
    } finally { setSaving(false) }
  }

  const handleFobReprocess = async (data: any) => {
    if (!reprocessModal) return
    setSaving(true)
    try {
      const res = await fetch('/api/fob', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reprocess', id: reprocessModal.id,
          batch_id: reprocessModal.batch_uuid, order_id: reprocessModal.order_id,
          fob_kg: reprocessModal.fob_kg, process_code: reprocessModal.process_code,
          process_route: reprocessModal.process_route || [],
          reprocess_type: data.reprocess_type, reprocess_kg: data.reprocess_kg,
          reprocess_mtr: data.reprocess_mtr, reprocess_taka: data.reprocess_taka,
          reprocess_reason: data.reprocess_reason,
        })
      }).then(x => x.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      const msg = data.reprocess_type === 'partial' && res.remain_kg > 0
        ? `🔄 ${res.repair_kg}Kg to Repairing · ${res.remain_kg}Kg → ${res.next_process}`
        : '🔄 Full batch sent to Repairing Orders'
      showToast(msg)
      setReprocessModal(null); load()
    } finally { setSaving(false) }
  }

  const handleReject = async (scope: string, reason: string) => {
    if (!rejectModal) return
    setSaving(true)
    try {
      const res = await fetch('/api/fob', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reprocess', id: rejectModal.id, reprocess_type: 'full', reprocess_reason: reason, fob_scope: scope === 'full' ? 'full' : undefined })
      }).then(x => x.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast(scope === 'full' ? `🔄 Full batch (${res.repair_kg} Kg, taka joined back) sent to Repairing` : `🔄 ${res.repair_kg} Kg sent to Repairing — the FOB taka stays as it is`)
      setRejectModal(null); load()
    } finally { setSaving(false) }
  }
  const handleUpdate = async () => {
    if (!editModal) return
    setSaving(true)
    try {
      const res = await fetch('/api/fob', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ action:'update', id:editModal.id, ...editData })
      }).then(r => r.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast('✓ Record updated'); setEditModal(null); load()
    } finally { setSaving(false) }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this FOB record?')) return
    const res = await fetch('/api/fob', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ action:'delete', id })
    }).then(r => r.json())
    if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
    showToast('✓ Deleted'); load()
  }

  const stats = {
    total:   records.length,
    dyeing:  records.filter(r => r.fob_type === 'dyeing').length,
    rolling: records.filter(r => r.fob_type === 'rolling').length,
    open:      records.filter(r => r.status === 'open' || !r.status).length,
    sent:      records.filter(r => r.status === 'sent').length,
    repairing: records.filter(r => r.status === 'repairing').length,
    approved:  records.filter(r => r.status === 'approved').length,
  }

  const visibleCols = COLUMNS.filter(c => !hiddenCols.has(c.key))

  // Only blank the page on the true first load; all the action handlers
  // (Mark Sent/Approved/Reprocess/Update/Delete) call load() again afterward.
  if (loading && records.length === 0) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center',
      height:'60vh', color:'var(--text-tertiary)', fontSize:14 }}>Loading FOB records…</div>
  )

  const modals = (<>
      {/* Edit modal */}
      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(null)}>
          <div className="modal" style={{ maxWidth:440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Edit FOB Record — {editModal.batch_id_str || editModal.batch_id}</span>
              <button className="small" onClick={() => setEditModal(null)}>✕</button>
            </div>
            <div style={{ background:'var(--bg-secondary)', borderRadius:8,
              padding:'10px 14px', marginBottom:14, fontSize:13 }}>
              <strong style={{ color:'var(--purple)' }}>{editModal.batch_id_str}</strong>
              <span style={{ color:'var(--text-secondary)', marginLeft:8 }}>
                {editModal.party} · {editModal.color} · {editModal.fob_kg} Kg · {editModal.process_code}
              </span>
            </div>
            <div style={{ fontSize:12, color:'var(--text-secondary)', marginBottom:12 }}>
              Status: <strong>{FOB_STATUS_LABEL[editModal.status || 'open'] || editModal.status}</strong> — change it with
              the Mark Sent / Approved / Reprocess buttons, so the batch moves with it.
            </div>
            <div className="form-group" style={{ marginBottom:14 }}>
              <label>Notes / Resolution</label>
              <textarea value={editData.notes} rows={3}
                onChange={e => setEditData((p: any) => ({ ...p, notes:e.target.value }))} />
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <button className="primary" onClick={handleUpdate} disabled={saving}>
                {saving ? 'Saving…' : '✓ Save'}
              </button>
              <button onClick={() => setEditModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
      {reprocessModal && (
        <ReprocessModal
          record={reprocessModal}
          onClose={() => setReprocessModal(null)}
          onConfirm={handleFobReprocess}
          saving={saving}
          sourceLabel="FOB"
          kgField="fob_kg"
        />
      )}
      {rejectModal && (() => { const tk = parseFloat(rejectModal.taka?.kg) || 0, wait = parseFloat(rejectModal.kg) || parseFloat(rejectModal.fob_kg) || 0; return (
        <ChoiceReasonModal title="FOB rejected — what goes to Repairing?" saving={saving} confirmLabel="Send to Repairing" onClose={() => setRejectModal(null)} onConfirm={handleReject}
          info={<><b style={{ color: 'var(--accent)' }}>{rejectModal.batch_id_str}</b> · {rejectModal.color} · {wait} Kg waiting + FOB taka <b>{rejectModal.taka?.batch_id}</b> {tk} Kg</>}
          options={[{ key: 'full', label: `Full batch — ${Math.round((wait + tk) * 100) / 100} Kg`, desc: `The FOB taka is joined back and one repair batch of ${Math.round((wait + tk) * 100) / 100} Kg goes to Repairing.` },
            { key: 'wait', label: `Only the waiting part — ${wait} Kg`, desc: `${wait} Kg goes to Repairing. The ${tk} Kg FOB taka stays as it is.` }]} />) })()}
  </>)

  // ── Phone: card list (components/MobileRecordCards.tsx)
  if (isMobile) {
    const ST: Record<string, [string, string, string]> = { open: ['#FEE2E2', '#991B1B', 'Open'], sent: ['#DBEAFE', '#1E40AF', '📤 Sent'], approved: ['#DCFCE7', '#16A34A', '✓ Approved'], repairing: ['#FEF3C7', '#D97706', '🔄 Repairing'] }
    return (
      <>
        <MobileRecordCards title="FOB" rows={filtered} idOf={r => r.id} onRefresh={load}
          tabs={[{ key: 'open', label: 'Open', match: r => r.status === 'open' || r.status === 'sent' }, { key: 'repairing', label: 'Repairing', match: r => r.status === 'repairing' },
                 { key: 'approved', label: 'Approved', match: r => r.status === 'approved' }, { key: 'all', label: 'All', match: () => true }]}
          searchFields={r => [r.batch_id_str, r.sub_prod_no, r.order_number, r.party, r.color, r.fob_type, r.article]}
          head={r => { const st = ST[r.status] || ['var(--bg-secondary)', 'var(--text-secondary)', r.status]; return {
            title: r.batch_id_str || r.batch_id, subProd: r.sub_prod_no, line1: `${r.order_number} · ${r.party}`, line2: `${r.article} · ${r.color}`,
            big: String(r.fob_kg ?? r.kg ?? ''), bigUnit: 'Kg', small: fmtDateTime(r.sent_at || r.created_at),
            chip: { text: st[2], bg: st[0], fg: st[1] }, edge: r.status === 'approved' ? '#16A34A' : r.status === 'repairing' ? '#D97706' : r.status === 'sent' ? '#2563EB' : '#DC2626',
            tags: [{ text: `at ${r.process_code || '?'}`, bg: '#E0E7FF', fg: '#3730A3' }, { text: r.fob_type === 'rolling' ? '🟣 Rolling FOB' : '🔵 Dyeing FOB', bg: '#F3E8FF', fg: '#7C3AED' },
                   ...(r.sent_at ? [{ text: `📤 ${new Date(r.sent_at).toLocaleDateString('en-GB')}`, bg: '#DBEAFE', fg: '#2563EB' }] : [])] } }}
          details={r => [['Batch kg', r.kg], ['Mtr', r.qty_mtr], ['Taka', r.no_of_taka], ['Machine', r.machine], ['Lab No.', r.lab_no], ['Lot', r.lot_no], ['Challan', r.challan_no], ['Blend', r.blend], ['GSM', r.gsm], ['Supervisor', r.supervisor], ['Finish', r.type_of_finish], ['Notes', r.notes]]}
          actions={r => (<>
            {!r.sent_at && r.status === 'open' && <button className="edit-only" onClick={() => handleMarkSent(r.id)} disabled={saving} style={mbtn('#2563EB', '#fff', undefined, true)}>📤 Mark Sent</button>}
            {canDecide(r) && <button className="edit-only" onClick={() => handleFobApproved(r)} disabled={saving} style={mbtn('#16A34A', '#fff')}>✓ Approved</button>}
            {canDecide(r) && <button className="edit-only" onClick={() => openReprocess(r)} disabled={saving} style={mbtn('#D97706', '#fff')}>🔄 Reprocess</button>}
            <button className="edit-only" onClick={() => { setEditModal(r); setEditData({ notes: r.notes || '' }) }} style={mbtn('var(--bg-primary)', 'var(--text-primary)', 'var(--border-medium)', !(isAdmin && r.status === 'approved'))}>Edit</button>
            {isAdmin && r.status === 'approved' && <button onClick={() => handleDelete(r.id)} style={mbtn('var(--bg-primary)', 'var(--danger)', 'var(--danger)')}>Delete</button>}
          </>)}
          batchLink={r => r.batch_id_str ? `/batches/${encodeURIComponent(r.batch_id_str)}` : null} />
        {modals}
      </>
    )
  }

  // ── Desktop: the shared record look (components/RecordGrid.tsx)
  const nm = (c: any) => c ? (procNames[c] || c) : ''
  const whereNow = (st: any, cur: any) => st === 'repairing' ? 'waiting to split' : st === 'pending' ? 'split done · not sent yet'
    : st === 'in-process' ? `split done · now at ${nm(cur)}` : st === 'done' ? 'completed' : st === 'faulty' ? 'faulty again' : String(st || '')
  const lnk = (href: string, t: string) => <a href={href} style={{ color: '#2563EB', fontWeight: 600, fontSize: 12, textDecoration: 'none', whiteSpace: 'nowrap' }}> {t} ›</a>
  const batchCell = (r: any) => <><a href={r.batch_id_str && r.batch_id_str !== '-' ? `/batches/${encodeURIComponent(r.batch_id_str)}` : undefined} style={{ color: 'var(--accent)', fontWeight: 700, textDecoration: 'none' }}>{r.batch_id_str || '-'}</a>
    <div className="ord-tiny">{[r.sub_prod_no, r.party !== '-' ? r.party : ''].filter(Boolean).join(' · ')}</div></>
  const extra = (keys: [string, string, number][]): RGCol[] => keys.map(([key, label, width]) => ({ key, label, width, hidden: true }))
  const acts: React.CSSProperties = { display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }
  const takaLine = (r: any) => { const t = r.taka; if (!t) return null
    return <div style={{ marginBottom: 2 }}>FOB taka <b>{t.kg} kg</b> ({t.batch_id}) — {r.status === 'sent' ? <b style={{ color: '#2563EB' }}>sent as FOB sample</b>
      : t.ready ? <b style={{ color: '#047857' }}>✓ FOB ready to send</b>
      : t.faulty || t.status === 'faulty' ? <b style={{ color: '#B91C1C' }}>marked faulty — see the Faulty page</b>
      : t.status === 'repairing' ? <b style={{ color: '#B45309' }}>in repair — waiting to split</b>
      : t.status === 'pending' ? <b>repaired — not sent yet</b>
      : t.status === 'reprocessed' ? <>joined back / reprocessed</>
      : <b>now at {nm(t.current) || t.status}</b>}</div> }
  const nextFob = (r: any) => (r.status || 'open') === 'open' || r.status === 'sent'
      ? <>{takaLine(r)}{(r.status || 'open') === 'open' && !(r.fob_kind === 'taka' && r.taka && !r.taka.ready) && <div className="ord-tiny" style={{ color: '#B45309' }}>Mark sent first — then Approved / Reprocess</div>}<span className="ord-tiny">{r.fob_kind === 'taka' ? `${r.kg ?? r.fob_kg} kg waiting at ${nm(r.process_code)}` : `waiting at ${nm(r.process_code)}`}</span>{lnk(`/fms/${encodeURIComponent(r.process_code || '')}`, `${nm(r.process_code)} FMS`)}</>
    : r.status === 'repairing' ? <>{r.reprocess_type === 'partial'
        ? <>Partial: {r.reprocess_kg} kg → <b>{r.batch_id_str}</b> ({whereNow(r.batch_status, r.batch_current)}) · the rest went on to {nm(r.next_process) || 'completed'}</>
        : <>Full reprocess → <b>{r.batch_id_str}</b> · {whereNow(r.batch_status, r.batch_current)}</>}{lnk('/repairing-order', 'Repairing')}</>
    : r.status === 'approved' ? <>Approved{r.approved_at ? ` ${fmtDateTime(r.approved_at)}` : ''} · batch {r.batch_status === 'done' ? 'completed' : r.batch_current ? `now at ${nm(r.batch_current)}` : String(r.batch_status || '')}</> : '-'
  const stFob = (r: any) => { const s = r.status || 'open'; return <span className={'spl-stg ' + (s === 'open' ? 'bad' : s === 'sent' ? 'run' : s === 'repairing' ? 'wait' : 'ok')}>{s === 'open' ? 'Open' : s === 'sent' ? '📤 Sent' : s === 'repairing' ? 'In repair' : 'Approved'}</span> }
  const columns: RGCol[] = [
    { key: 'created_at', label: 'Raised', width: 128, render: r => <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.created_at)}</span>, text: r => fmtDateTime(r.created_at) },
    { key: 'batch_id_str', label: 'Batch', width: 190, render: batchCell, text: r => `${r.batch_id_str} ${r.sub_prod_no || ''} ${r.party}` },
    ...extra([['order_number','Order #',120],['sub_prod_no','Sub Prod No.',120],['party','Party',120],['sub_party','Sub Party',110],['article','Article',110],['blend','Blend',70],['gsm','GSM',60],['lab_no','Lab No.',90],['challan_no','Challan No.',100]]).slice(0, 5),
    { key: 'color', label: 'Colour', width: 120, render: r => <b>{r.color}</b> },
    ...extra([['blend','Blend',70],['gsm','GSM',60],['lab_no','Lab No.',90],['challan_no','Challan No.',100]]),
    { key: 'fob_kg', label: 'FOB kg', width: 80, num: true, render: r => <b>{r.fob_kg}</b> },
    ...extra([['kg','Batch kg',80],['qty_mtr','Qty (mtr)',80],['no_of_taka','Taka',60]]),
    ...extra([['type_of_finish','Finish',100],['type_of_packing','Packing',90],['supervisor','Supervisor',110],['machine','Machine',150]]),
    { key: 'process_code', label: 'Process · type', width: 160, render: r => <><b>{nm(r.process_code)}</b> · {r.fob_type === 'rolling' ? 'Rolling FOB' : 'Dyeing FOB'}<div className="ord-tiny">{r.fob_kind === 'taka' ? '1 Taka FOB' : 'Sample'}</div></>,
      text: r => `${nm(r.process_code)} ${r.fob_type} fob ${r.fob_kind === 'taka' ? '1 taka' : 'sample'}` },
    { key: 'notes', label: 'Reason', width: 170 },
    { key: 'sent_at', label: 'Sent', width: 128, hidden: true, render: r => r.sent_at ? fmtDateTime(r.sent_at) : '-', text: r => r.sent_at ? fmtDateTime(r.sent_at) : '' },
    { key: 'status', label: 'Status', width: 110, render: stFob, text: r => r.status === 'repairing' ? 'in repair' : String(r.status || 'open') },
    { key: 'next', label: 'What happened next', width: 290, render: nextFob },
    { key: 'actions', label: 'Actions', width: 330, text: () => '', render: r => (
      <div style={acts}>
        {!r.sent_at && (r.status || 'open') === 'open' && (r.fob_kind !== 'taka' || !r.taka || r.taka.ready) && <button className="edit-only" onClick={() => handleMarkSent(r.id)} disabled={saving} style={rgBtn('blue')}>📤 Mark sent</button>}
        {canDecide(r) && <button className="edit-only" onClick={() => handleFobApproved(r)} disabled={saving} style={rgBtn('green')}>✓ Approved</button>}
        {canDecide(r) && <button className="edit-only" onClick={() => openReprocess(r)} disabled={saving} style={rgBtn('amber')}>🔄 Reprocess</button>}
        <button className="edit-only" onClick={() => { setEditModal(r); setEditData({ notes: r.notes || '' }) }} style={rgBtn('grey')}>Notes</button>
        {isAdmin && r.status === 'approved' && <button onClick={() => handleDelete(r.id)} style={rgBtn('red')}>Delete</button>}
      </div>) },
  ]
  const isOpen = (r: any) => (r.status || 'open') === 'open' || r.status === 'sent'
  return (
    <>
      <RecordGrid code="FOB" color="#7C3AED" title="FOB" subtitle="Batches waiting for a FOB decision · the batch stays at its process until Approved or Reprocess"
        kpis={[{ label: 'Open', value: stats.open, color: stats.open ? '#B91C1C' : undefined }, { label: 'Sent', value: stats.sent }, { label: 'In repair', value: stats.repairing, color: '#B45309' },
          { label: 'Approved', value: stats.approved, color: '#047857' }, { label: 'Dyeing / Rolling', value: `${stats.dyeing} / ${stats.rolling}` }]}
        tabs={[{ key: 'open', label: 'Open', match: isOpen }, { key: 'repairing', label: 'In repair', match: r => r.status === 'repairing' },
          { key: 'closed', label: 'Closed', match: r => r.status === 'approved' }, { key: 'all', label: 'All', match: () => true }]}
        defaultTab="open" rows={records} columns={columns} idOf={r => r.id} prefPage="fob"
        searchFields={r => [r.order_number, r.party, r.batch_id_str, r.sub_prod_no, r.color, r.fob_type, r.article]}
        processOf={r => r.process_code || ''} processNames={procNames} onRefresh={load} toast={toast}
        legend="1 Taka FOB: its taka runs on to Packing; Mark sent appears when it is ready · Approved / Reprocess appear after Mark sent · Mark sent = the FOB sample has gone out · Approved sends the batch to its next step · Reprocess sends fabric to Repairing" emptyText="No FOB records." />
      {modals}
    </>
  )
}
