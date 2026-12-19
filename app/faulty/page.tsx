'use client'
import { SubProdCell } from '@/components/SubProd'
import { getActiveUserRecord, isAdminUser } from '@/lib/permissions'
import { useIsMobile } from '@/lib/useIsMobile'
import MobileRecordCards, { mbtn } from '@/components/MobileRecordCards'

import React from 'react'
import RecordGrid, { RGCol, useProcessNames, rgBtn } from '@/components/RecordGrid'
import { useEffect, useState, useCallback } from 'react'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import ReprocessModal from '@/components/ReprocessModal'
import ChoiceReasonModal from '@/components/ChoiceReasonModal'

function fmtDateTime(d: any) {
  if (!d) return '-'
  try {
    const dt = new Date(d)
    return dt.toLocaleDateString('en-GB') + ' ' + dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  } catch { return String(d) }
}

const STATUS_COLORS: Record<string, { bg: string; color: string }> = {
  open:          { bg: '#FEE2E2', color: '#991B1B' },
  repairing:     { bg: '#FEF3C7', color: '#92400E' },
  resolved:      { bg: '#D1FAE5', color: '#065F46' },
  'written-off': { bg: '#F3F4F6', color: '#6B7280' },
}

const COLUMNS = [
  { key: 'sent_at',        label: 'TIMESTAMP',    width: 145 },
  { key: 'order_number',   label: 'ORDER #',       width: 120 },
  { key: 'batch_id_str',   label: 'BATCH #',       width: 140 },
  { key: 'sub_prod_no',    label: 'SUB PROD NO.',  width: 120 },
  { key: 'party',          label: 'PARTY',         width: 100 },
  { key: 'article',        label: 'ARTICLE',       width: 90  },
  { key: 'blend',          label: 'BLEND',         width: 70  },
  { key: 'gsm',            label: 'GSM',           width: 60  },
  { key: 'color',          label: 'COLOR',         width: 90  },
  { key: 'lab_no',         label: 'LAB NO.',       width: 90  },
  { key: 'challan_no',     label: 'CHALLAN NO.',   width: 100 },
  { key: 'kg',             label: 'QTY (KG)',      width: 80  },
  { key: 'qty_mtr',        label: 'QTY (MTR)',     width: 80  },
  { key: 'no_of_taka',     label: 'TAKA',          width: 60  },
  { key: 'type_of_finish', label: 'FINISH',        width: 100 },
  { key: 'type_of_packing',label: 'PACKING',       width: 90  },
  { key: 'supervisor',     label: 'SUPERVISOR',    width: 110 },
  { key: 'machine',        label: 'MACHINE',       width: 150 },
  { key: 'process_code',   label: 'PROCESS',       width: 80  },
  { key: 'faulty_type',    label: 'FAULTY TYPE',   width: 110 },
  { key: 'faulty_kg',      label: 'FAULTY KG',     width: 80  },
  { key: 'status',         label: 'STATUS',        width: 90  },
  { key: 'if_ok',          label: 'IF OK',         width: 60  },
  { key: 'notes',          label: 'NOTES',         width: 160 },
  { key: 'actions',        label: 'ACTIONS',       width: 110 },
]

export default function FaultyPage() {
  const [isAdmin, setIsAdmin] = useState(false)
  const isMobile = useIsMobile()
  const procNames = useProcessNames()
  useEffect(() => { setIsAdmin(isAdminUser(getActiveUserRecord())) }, [])
  const [records,      setRecords]      = useState<any[]>([])
  const [loading,      setLoading]      = useState(true)
  const [search,       setSearch]       = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [toast,        setToast]        = useState('')
  const [editModal,    setEditModal]    = useState<any>(null)
  const [editData,     setEditData]     = useState<any>({})
  const [saving,          setSaving]       = useState(false)
  const [hiddenCols,      setHiddenCols]   = useState<Set<string>>(new Set())
  const [showColMenu,     setShowColMenu]  = useState(false)
  const [okModal,         setOkModal]      = useState<any>(null)
  const [reprocessModal,  setReprocessModal]= useState<any>(null)
  const [reprocessReason, setReprocessReason] = useState('')
  const [takaModal,       setTakaModal]       = useState<any>(null)   // a faulty FOB taka: only the taka, or the full batch
  const openReprocess = (r: any) => { if (r.fob_taka) setTakaModal(r); else { setReprocessModal(r); setReprocessReason('') } }

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  // silent = auto-refresh: no spinner, the table just updates in place
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const res = await fetch('/api/faulty', { cache: 'no-store' }).then(r => r.json())
      if (res.ok) setRecords(res.data || [])
      else console.error('Faulty load error:', res.error)
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load(true))

  const filtered = records.filter(r => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false
    if (search.trim()) {
      const q = search.toLowerCase()
      return [r.order_number, r.party, r.batch_id_str, r.sub_prod_no, r.color, r.faulty_type, r.article]
        .some(v => String(v ?? '').toLowerCase().includes(q))
    }
    return true
  })

  // ── Mark OK ─────────────────────────────────────────────────────────────
  const handleMarkOk = async () => {
    if (!okModal) return
    setSaving(true)
    try {
      const res = await fetch('/api/faulty', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action:         'mark_ok',
          id:             okModal.id,
          batch_id:       okModal.batch_uuid,
          process_code:   okModal.process_code,
          process_route:  okModal.process_route || [],
        })
      }).then(r => r.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      const next = res.next_process
      showToast(next ? `✓ Batch marked OK → sent to ${next}` : '✓ Batch marked OK — completed')
      setOkModal(null)
      load()
    } finally { setSaving(false) }
  }

  // ── Reprocess (Full or Partial) ──────────────────────────────────────────
  const handleReprocess = async (data: any) => {
    if (!reprocessModal) return
    setSaving(true)
    try {
      const res = await fetch('/api/faulty', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action:           'reprocess',
          id:               reprocessModal.id,
          batch_id:         reprocessModal.batch_uuid,
          order_id:         reprocessModal.order_id,
          faulty_kg:        reprocessModal.faulty_kg,
          process_code:     reprocessModal.process_code,
          process_route:    reprocessModal.process_route || [],
          reprocess_type:   data.reprocess_type,
          reprocess_kg:     data.reprocess_kg,
          reprocess_mtr:    data.reprocess_mtr,
          reprocess_taka:   data.reprocess_taka,
          reprocess_reason: data.reprocess_reason,
        })
      }).then(r => r.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      const msg = data.reprocess_type === 'partial' && res.remain_kg > 0
        ? `🔄 ${res.repair_kg}Kg to Repairing · ${res.remain_kg}Kg → ${res.next_process}`
        : '🔄 Full batch sent to Repairing Orders'
      showToast(msg)
      setReprocessModal(null)
      load()
    } finally { setSaving(false) }
  }

  const handleTakaReprocess = async (scope: string, reason: string) => {
    if (!takaModal) return
    setSaving(true)
    try {
      const res = await fetch('/api/faulty', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reprocess', id: takaModal.id, reprocess_type: 'full', reprocess_reason: reason, fob_scope: scope })
      }).then(x => x.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast(scope === 'full' ? `🔄 Full batch (${res.repair_kg} Kg) sent to Repairing — taken off the FOB page` : `🔄 FOB taka (${res.repair_kg} Kg) sent to Repairing — the rest stays on the FOB page`)
      setTakaModal(null); load()
    } finally { setSaving(false) }
  }
  const handleUpdate = async () => {
    if (!editModal) return
    setSaving(true)
    try {
      const res = await fetch('/api/faulty', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update', id: editModal.id, ...editData })
      }).then(r => r.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast('✓ Record updated')
      setEditModal(null)
      load()
    } finally { setSaving(false) }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this faulty record?')) return
    const res = await fetch('/api/faulty', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', id })
    }).then(r => r.json())
    if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
    showToast('✓ Deleted')
    load()
  }

  const stats = {
    total:     records.length,
    open:      records.filter(r => r.status === 'open').length,
    repairing: records.filter(r => r.status === 'repairing').length,
    resolved:  records.filter(r => r.status === 'resolved').length,
  }

  const visibleCols = COLUMNS.filter(c => !hiddenCols.has(c.key))

  // Only blank the page on the true first load; handleMarkOk/handleReprocess/
  // handleUpdate/handleDelete all call load() again afterward, which would
  // otherwise replace this whole page with "Loading…" on every action.
  if (loading && records.length === 0) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center',
      height:'60vh', color:'var(--text-tertiary)', fontSize:14 }}>
      Loading faulty records…
    </div>
  )

  const modals = (<>
      {takaModal && (
        <ChoiceReasonModal title="Faulty FOB taka — what goes to Repairing?" saving={saving} confirmLabel="Send to Repairing" onClose={() => setTakaModal(null)} onConfirm={handleTakaReprocess}
          info={<><b style={{ color: 'var(--accent)' }}>{takaModal.batch_id_str}</b> · {takaModal.color} · {takaModal.kg ?? takaModal.faulty_kg} Kg — this is a FOB taka; the rest of its batch is waiting on the FOB page</>}
          options={[{ key: 'taka', label: 'Only the FOB taka', desc: 'The taka goes to Repairing and follows the normal repair rule. The rest stays on the FOB page, still waiting.' },
            { key: 'full', label: 'Full batch', desc: 'The waiting part is taken off the FOB page and joined with the taka. The whole batch goes to Repairing.' }]} />
      )}
      {/* Edit modal */}
      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(null)}>
          <div className="modal" style={{ maxWidth:480 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Edit Faulty Record — {editModal.batch_id_str || editModal.batch_id}</span>
              <button className="small" onClick={() => setEditModal(null)}>✕</button>
            </div>
            <div style={{ background:'var(--bg-secondary)', borderRadius:8, padding:'10px 14px', marginBottom:14, fontSize:13 }}>
              <strong style={{ color:'var(--danger)' }}>{editModal.batch_id_str}</strong>
              <span style={{ color:'var(--text-secondary)', marginLeft:8 }}>
                {editModal.party} · {editModal.color} · {editModal.faulty_kg} Kg · {editModal.process_code}
              </span>
            </div>
            <div className="form-group" style={{ marginBottom:12 }}>
              <label>Status</label>
              <select value={editData.status}
                onChange={e => setEditData((p: any) => ({ ...p, status:e.target.value }))}>
                {/* Only Written Off can be set by hand — Mark OK / Reprocess move the batch too */}
                <option value={editModal.status}>{(editModal.status || 'open').replace(/^./, (c: string) => c.toUpperCase())} (current)</option>
                {(editModal.status || 'open') === 'open' && <option value="written-off">Written Off (batch finished, not reprocessed)</option>}
              </select>
            </div>
            <div className="form-group" style={{ marginBottom:12 }}>
              <label>Notes</label>
              <textarea value={editData.notes} rows={3}
                onChange={e => setEditData((p: any) => ({ ...p, notes:e.target.value }))} />
            </div>
            <div className="form-group" style={{ marginBottom:14 }}>
              <label style={{ display:'flex', alignItems:'center', gap:8, cursor:'pointer' }}>
                <input type="checkbox" checked={!!editData.if_ok}
                  onChange={e => setEditData((p: any) => ({ ...p, if_ok:e.target.checked }))}
                  style={{ accentColor:'var(--success)' }} />
                Mark as "If OK" (batch passes inspection)
              </label>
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
      {/* Mark OK Modal */}
      {okModal && (
        <div className="modal-overlay" onClick={() => setOkModal(null)}>
          <div className="modal" style={{ maxWidth:440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Mark Batch as OK</span>
              <button className="small" onClick={() => setOkModal(null)}>✕</button>
            </div>
            <div style={{ background:'#F0FDF4', borderRadius:8, padding:'12px 14px', marginBottom:14 }}>
              <div style={{ fontSize:13, fontWeight:700, color:'#16A34A', marginBottom:4 }}>
                ✓ Batch passes inspection
              </div>
              <div style={{ fontSize:12, color:'#374151' }}>
                <strong>{okModal.batch_id_str}</strong> was faulty at <strong>{okModal.process_code}</strong>
              </div>
              <div style={{ fontSize:12, color:'#6B7280', marginTop:6 }}>
                {(() => {
                  const route = okModal.process_route || []
                  const idx = route.findIndex((c: string) => c.toUpperCase() === okModal.process_code?.toUpperCase() || c === okModal.process_code)
                  const next = idx >= 0 && idx < route.length - 1 ? route[idx + 1] : null
                  return next
                    ? `→ Batch will be sent to ${next} process`
                    : '→ Batch has no next process — will be marked complete'
                })()}
              </div>
            </div>
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button onClick={() => setOkModal(null)}>Cancel</button>
              <button onClick={handleMarkOk} disabled={saving}
                style={{ padding:'8px 20px', fontSize:13, fontWeight:700, border:'none',
                  borderRadius:6, cursor:'pointer', background:'#16A34A', color:'white' }}>
                {saving ? 'Processing…' : '✓ Confirm OK'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reprocess Modal — Full or Partial */}
      {reprocessModal && (
        <ReprocessModal
          record={reprocessModal}
          onClose={() => setReprocessModal(null)}
          onConfirm={handleReprocess}
          saving={saving}
          sourceLabel="Faulty"
          kgField="faulty_kg"
        />
      )}
  </>)

  // ── Phone: card list (components/MobileRecordCards.tsx)
  if (isMobile) {
    const ST: Record<string, [string, string, string]> = { open: ['#FEE2E2', '#991B1B', 'Open'], repairing: ['#FEF3C7', '#D97706', '🔄 In repair'], resolved: ['#DCFCE7', '#16A34A', '✓ Resolved'], 'written-off': ['var(--bg-secondary)', 'var(--text-tertiary)', '✕ Written off'] }
    return (
      <>
        <MobileRecordCards title="Faulty" rows={filtered} idOf={r => r.id} onRefresh={load}
          tabs={[{ key: 'open', label: 'Open', match: r => r.status === 'open' }, { key: 'repairing', label: 'In repair', match: r => r.status === 'repairing' },
                 { key: 'closed', label: 'Closed', match: r => r.status === 'resolved' || r.status === 'written-off' }, { key: 'all', label: 'All', match: () => true }]}
          searchFields={r => [r.batch_id_str, r.sub_prod_no, r.order_number, r.party, r.color, r.faulty_type, r.article]}
          head={r => { const st = ST[r.status] || ['var(--bg-secondary)', 'var(--text-secondary)', r.status]; return {
            title: r.batch_id_str || r.batch_id, subProd: r.sub_prod_no, line1: `${r.order_number} · ${r.party}`, line2: `${r.article} · ${r.color}`,
            big: String(r.faulty_kg ?? r.kg ?? ''), bigUnit: 'Kg faulty', small: fmtDateTime(r.sent_at || r.created_at),
            chip: { text: st[2], bg: st[0], fg: st[1] }, edge: r.status === 'open' ? '#DC2626' : r.status === 'repairing' ? '#D97706' : r.status === 'resolved' ? '#16A34A' : '#9CA3AF',
            tags: [{ text: `at ${r.process_code || '?'}`, bg: '#E0E7FF', fg: '#3730A3' }, { text: r.faulty_type || 'Defect', bg: '#FEE2E2', fg: '#991B1B' }, ...(r.if_ok ? [{ text: '✓ OK', bg: '#DCFCE7', fg: '#166534' }] : [])] } }}
          details={r => [['Batch kg', r.kg], ['Mtr', r.qty_mtr], ['Taka', r.no_of_taka], ['Machine', r.machine], ['Lab No.', r.lab_no], ['Lot', r.lot_no], ['Challan', r.challan_no], ['Blend', r.blend], ['GSM', r.gsm], ['Supervisor', r.supervisor], ['Finish', r.type_of_finish], ['Notes', r.notes]]}
          actions={r => (<>
            {r.status === 'open' && <button className="edit-only" onClick={() => setOkModal(r)} style={mbtn('#16A34A', '#fff')}>✓ Mark OK</button>}
            {r.status === 'open' && <button className="edit-only" onClick={() => openReprocess(r)} style={mbtn('#D97706', '#fff')}>🔄 Reprocess</button>}
            <button className="edit-only" onClick={() => { setEditModal(r); setEditData({ status: r.status, notes: r.notes || '', if_ok: r.if_ok }) }} style={mbtn('var(--bg-primary)', 'var(--text-primary)', 'var(--border-medium)', r.status !== 'open')}>Edit</button>
            {isAdmin && (r.status === 'resolved' || r.status === 'written-off') && <button onClick={() => handleDelete(r.id)} style={mbtn('var(--bg-primary)', 'var(--danger)', 'var(--danger)')}>Delete</button>}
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
  const nextFaulty = (r: any) => r.status === 'open' ? <span className="ord-tiny">waiting for a decision — Mark OK, Reprocess or Write Off</span>
    : r.status === 'repairing' ? <>{r.reprocess_type === 'partial'
        ? <>Partial: {r.reprocess_kg} kg → <b>{r.batch_id_str}</b> ({whereNow(r.batch_status, r.batch_current)}) · the rest went on to {nm(r.next_process) || 'completed'}</>
        : <>Full reprocess → <b>{r.batch_id_str}</b> · {whereNow(r.batch_status, r.batch_current)}</>}{lnk('/repairing-order', 'Repairing')}</>
    : r.status === 'resolved' ? <>Marked OK · batch {r.batch_status === 'done' ? 'completed' : r.batch_current ? `now at ${nm(r.batch_current)}` : String(r.batch_status || '')}</>
    : r.status === 'written-off' ? 'Written off — batch closed' : '-'
  const stFaulty = (r: any) => <span className={'spl-stg ' + (r.status === 'open' ? 'bad' : r.status === 'repairing' ? 'wait' : r.status === 'resolved' ? 'ok' : 'grey')}>
    {r.status === 'open' ? 'Open' : r.status === 'repairing' ? 'In repair' : r.status === 'resolved' ? '✓ Resolved' : 'Written off'}</span>
  const columns: RGCol[] = [
    { key: 'created_at', label: 'Marked', width: 128, render: r => <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.created_at)}</span>, text: r => fmtDateTime(r.created_at) },
    { key: 'batch_id_str', label: 'Batch', width: 190, render: batchCell, text: r => `${r.batch_id_str} ${r.sub_prod_no || ''} ${r.party}` },
    ...extra([['order_number','Order #',120],['sub_prod_no','Sub Prod No.',120],['party','Party',120],['sub_party','Sub Party',110],['article','Article',110]]),
    { key: 'color', label: 'Colour', width: 120, render: r => <b>{r.color}</b> },
    ...extra([['blend','Blend',70],['gsm','GSM',60],['lab_no','Lab No.',90],['challan_no','Challan No.',100]]),
    { key: 'faulty_kg', label: 'Faulty kg', width: 84, num: true, render: r => <b>{r.faulty_kg}</b> },
    ...extra([['kg','Batch kg',80],['qty_mtr','Qty (mtr)',80],['no_of_taka','Taka',60]]),
    ...extra([['type_of_finish','Finish',100],['type_of_packing','Packing',90],['supervisor','Supervisor',110],['machine','Machine',150]]),
    { key: 'process_code', label: 'Process', width: 130, render: r => <b>{nm(r.process_code)}</b>, text: r => nm(r.process_code) },
    { key: 'faulty_type', label: 'Fault', width: 170 },
    { key: 'notes', label: 'Notes', width: 160, hidden: true },
    { key: 'if_ok', label: 'If OK', width: 60, hidden: true, render: r => r.if_ok ? '✓' : '-', text: r => r.if_ok ? 'ok' : '' },
    { key: 'status', label: 'Status', width: 110, render: stFaulty, text: r => r.status === 'repairing' ? 'in repair' : String(r.status || '') },
    { key: 'next', label: 'What happened next', width: 290, render: nextFaulty },
    { key: 'actions', label: 'Actions', width: 330, text: () => '', render: r => (
      <div style={acts}>
        {r.status === 'open' && <button className="edit-only" onClick={() => setOkModal(r)} disabled={saving} style={rgBtn('green')}>✓ Mark OK</button>}
        {r.status === 'open' && <button className="edit-only" onClick={() => openReprocess(r)} disabled={saving} style={rgBtn('amber')}>🔄 Reprocess</button>}
        <button className="edit-only" onClick={() => { setEditModal(r); setEditData({ status: r.status, notes: r.notes || '', if_ok: r.if_ok }) }} style={rgBtn('grey')}>{r.status === 'open' ? 'Notes / Write off' : 'Notes'}</button>
        {isAdmin && (r.status === 'resolved' || r.status === 'written-off') && <button onClick={() => handleDelete(r.id)} style={rgBtn('red')}>Delete</button>}
      </div>) },
  ]
  return (
    <>
      <RecordGrid code="F" color="#DC2626" title="Faulty" subtitle="Batches stopped as faulty · Mark OK sends it on, Reprocess sends it to Repairing, Write Off closes it"
        kpis={[{ label: 'Open', value: stats.open, color: stats.open ? '#B91C1C' : undefined }, { label: 'In repair', value: stats.repairing, color: '#B45309' },
          { label: 'Resolved', value: stats.resolved, color: '#047857' }, { label: 'Written off', value: records.filter(r => r.status === 'written-off').length }]}
        tabs={[{ key: 'open', label: 'Open', match: r => r.status === 'open' }, { key: 'repairing', label: 'In repair', match: r => r.status === 'repairing' },
          { key: 'closed', label: 'Closed', match: r => r.status === 'resolved' || r.status === 'written-off' }, { key: 'all', label: 'All', match: () => true }]}
        defaultTab="open" rows={records} columns={columns} idOf={r => r.id} prefPage="faulty"
        searchFields={r => [r.order_number, r.party, r.batch_id_str, r.sub_prod_no, r.color, r.faulty_type, r.article]}
        processOf={r => r.process_code || ''} processNames={procNames} onRefresh={load} toast={toast} emptyText="No faulty records." />
      {modals}
    </>
  )
}
