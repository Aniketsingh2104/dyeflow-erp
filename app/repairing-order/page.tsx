'use client'

import { SubProdCell } from '@/components/SubProd'
import { useIsMobile } from '@/lib/useIsMobile'
import MobileRecordCards, { mbtn } from '@/components/MobileRecordCards'
import React from 'react'
import RecordGrid, { RGCol, useProcessNames, rgBtn } from '@/components/RecordGrid'
import { useEffect, useState, useCallback } from 'react'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'

function fmtDateTime(d: any) {
  if (!d) return '-'
  try {
    const dt = new Date(d)
    return dt.toLocaleDateString('en-GB') + ' ' + dt.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' })
  } catch { return String(d) }
}

const COLUMNS = [
  { key:'created_at',       label:'TIMESTAMP',      width:145 },
  { key:'order_number',     label:'ORDER #',         width:120 },
  { key:'batch_id_str',     label:'BATCH #',         width:140 },
  { key:'sub_prod_no',      label:'SUB PROD NO.',    width:120 },
  { key:'party',            label:'PARTY',           width:100 },
  { key:'sub_party',        label:'SUB PARTY',       width:100 },
  { key:'article',          label:'ARTICLE',         width:90  },
  { key:'blend',            label:'BLEND',           width:70  },
  { key:'gsm',              label:'GSM',             width:60  },
  { key:'color',            label:'COLOR',           width:90  },
  { key:'lab_no',           label:'LAB NO.',         width:90  },
  { key:'challan_no',       label:'CHALLAN NO.',     width:100 },
  { key:'repair_kg',        label:'REPAIR KG',       width:90  },
  { key:'repair_mtr',       label:'REPAIR MTR',      width:90  },
  { key:'repair_taka',      label:'REPAIR TAKA',     width:90  },
  { key:'type_of_finish',   label:'FINISH',          width:100 },
  { key:'type_of_packing',  label:'PACKING',         width:90  },
  { key:'supervisor',       label:'SUPERVISOR',      width:110 },
  { key:'machine',          label:'MACHINE',         width:150 },
  { key:'process_route',    label:'PROCESS ROUTE',   width:200 },
  { key:'source_type',      label:'SOURCE',          width:80  },
  { key:'reprocess_type',   label:'TYPE',            width:80  },
  { key:'status',           label:'STATUS',          width:90  },
  { key:'notes',            label:'NOTES',           width:160 },
  { key:'actions',          label:'ACTIONS',         width:220 },
]

export default function RepairingOrderPage() {
  const [records,       setRecords]       = useState<any[]>([])
  const [loading,       setLoading]       = useState(true)
  const [statusFilter,  setStatusFilter]  = useState('all')
  const [search,        setSearch]        = useState('')
  const [toast,         setToast]         = useState('')
  const [saving,        setSaving]        = useState(false)
  const [hiddenCols,    setHiddenCols]    = useState<Set<string>>(new Set())
  const [showColMenu,   setShowColMenu]   = useState(false)

  const [editModal,     setEditModal]     = useState<any>(null)
  const isMobile = useIsMobile()
  const procNames = useProcessNames()
  const [editData,      setEditData]      = useState<any>({})
  const [splitModal,    setSplitModal]    = useState<any>(null)
  const [splitParts,    setSplitParts]    = useState<any[]>([])
  const [assignModal,   setAssignModal]   = useState<any>(null)
  const [chosenSup,     setChosenSup]     = useState('')
  const [supervisors,   setSupervisors]   = useState<any[]>([])
  const [machines,      setMachines]      = useState<any[]>([])

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  // silent = auto-refresh: no spinner, the table just updates in place
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [repRes, supRes, machRes] = await Promise.all([
        fetch('/api/repairing-orders', { cache:'no-store' }).then(r=>r.json()),
        fetch('/api/supervisors',      { cache:'no-store' }).then(r=>r.json()).catch(()=>({data:[]})),
        fetch('/api/machines',         { cache:'no-store' }).then(r=>r.json()).catch(()=>({data:[]})),
      ])
      if (repRes.ok) setRecords(repRes.data || [])
      setSupervisors(supRes.data || [])
      setMachines(machRes.data || [])
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load(true))

  const filtered = records.filter(r => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false
    if (search.trim()) {
      const q = search.toLowerCase()
      return [r.order_number, r.party, r.batch_id_str, r.sub_prod_no, r.color, r.article]
        .some(v => String(v ?? '').toLowerCase().includes(q))
    }
    return true
  })

  const revertId = (batchId: string) => {
    if (!batchId) return batchId
    if (batchId.match(/-R{2,}$/)) return batchId.slice(0, -1)
    if (batchId.endsWith('-R')) return batchId.slice(0, -2)
    return batchId
  }

  const getSplitId = (baseBatchId: string, idx: number) => `${baseBatchId}-S${idx}`

  const handleDelete = async (r: any) => {
    if (r.batch_status && r.batch_status !== 'repairing') {
      alert(`${r.batch_id_str} has already been split / sent on — the reprocess can no longer be undone.`); return
    }
    const msg = r.reprocess_type === 'partial'
      ? `Undo the reprocess: send ${r.batch_id_str} back to ${r.source_type === 'fob' ? 'FOB' : 'Faulty'} page?\nIt stays a separate batch (${r.batch_id_str}); the original batch is not touched.`
      : `Undo the reprocess: send ${r.batch_id_str} back to ${r.source_type === 'fob' ? 'FOB' : 'Faulty'} page?\nBatch ID will revert: ${r.batch_id_str} -> ${revertId(r.batch_id_str)}`
    if (!confirm(msg)) return
    setSaving(true)
    try {
      const res = await fetch('/api/repairing-orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: r.id })
      }).then(x => x.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast('Batch ' + res.reverted_batch_id + ' returned to ' + (res.source_type === 'fob' ? 'FOB' : 'Faulty') + ' page')
      load()
    } finally { setSaving(false) }
  }

  const handleUpdate = async () => {
    if (!editModal) return
    setSaving(true)
    try {
      const res = await fetch('/api/repairing-orders', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ action:'update', id:editModal.id, ...editData })
      }).then(r=>r.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast('Updated'); setEditModal(null); load()
    } finally { setSaving(false) }
  }

  const doFullSplit = async (r: any) => {
    if (!r.batch_id) { alert('Error: Batch not linked. Refresh and try again.'); return }
    if (!confirm('Full Split: ' + r.batch_id_str + ' (' + (r.batch_kg ?? r.repair_kg) + ' Kg) will appear on Splitted Orders as a single batch.')) return
    setSaving(true)
    try {
      const res = await fetch('/api/repairing-orders', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ action:'full_split', id:r.id })
      }).then(x=>x.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast(r.batch_id_str + ' now on Splitted Orders page')
      load()
    } finally { setSaving(false) }
  }

  const openSplitModal = (r: any) => {
    const kg   = parseFloat(r.batch_kg ?? r.repair_kg) || 0
    const mtr  = parseFloat(r.repair_mtr) || 0
    const taka = parseInt(r.repair_taka)  || 0
    setSplitModal(r)
    setSplitParts([
      { kg: +(kg/2).toFixed(2), mtr: Math.round(mtr/2), taka: Math.round(taka/2), machine_id: '' },
      { kg: +(kg - +(kg/2).toFixed(2)).toFixed(2), mtr: mtr - Math.round(mtr/2), taka: taka - Math.round(taka/2), machine_id: '' },
    ])
  }

  const saveSplits = async () => {
    if (!splitModal) return
    const totalKg = splitParts.reduce((s,p) => s + (parseFloat(p.kg)||0), 0)
    if (totalKg <= 0) { alert('Enter batch quantities.'); return }
    if (!splitModal.batch_id) { alert('Error: Batch not linked. Refresh and try again.'); return }
    setSaving(true)
    try {
      // Server validates the total, creates -S1, -S2 … and the process rows
      const res = await fetch('/api/repairing-orders', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({
          action: 'split', id: splitModal.id,
          parts: splitParts.map(p => ({
            kg: parseFloat(p.kg)||0, mtr: parseFloat(p.mtr)||0, taka: parseInt(p.taka)||0,
            machine_id: p.machine_id || splitModal.machine_id || null,
          })),
        })
      }).then(x=>x.json())
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      showToast('Split into ' + (res.batches?.length || splitParts.length) + ' batches - now on Splitted Orders page')
      setSplitModal(null); setSplitParts([]); load()
    } finally { setSaving(false) }
  }

  const doReassign = async () => {
    if (!assignModal || !chosenSup) return
    const sup = supervisors.find((s:any) => s.name === chosenSup)
    if (!sup) { alert('Supervisor not found'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/batches', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ action:'update', id: assignModal.batch_id, supervisor_id: sup.id })
      }).then(x=>x.json()).catch(() => ({ ok:false, error:'Network error' }))
      if (!res.ok) { alert('Not reassigned: ' + (res.error || 'Unknown error')); return }
      showToast('Reassigned to ' + chosenSup)
      setAssignModal(null); setChosenSup(''); load()
    } finally { setSaving(false) }
  }

  const stats = {
    total:     records.length,
    pending:   records.filter(r => r.status === 'pending').length,
    inRepair:  records.filter(r => r.status === 'In Repair').length,
    completed: records.filter(r => r.status === 'completed').length,
  }

  const visibleCols = COLUMNS.filter(c => !hiddenCols.has(c.key))

  // Only blank the page on the true first load; handleDelete/handleUpdate/
  // doFullSplit/saveSplits/doReassign all call load() again afterward.
  if (loading && records.length === 0) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center',
      height:'60vh', color:'var(--text-tertiary)', fontSize:14 }}>
      Loading repairing orders...
    </div>
  )

  const modals = (<>
      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(null)}>
          <div className="modal" style={{ maxWidth:440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Update Repairing Order</span>
              <button className="small" onClick={() => setEditModal(null)}>X</button>
            </div>
            <div style={{ background:'var(--bg-secondary)', borderRadius:8, padding:'10px 14px', marginBottom:14, fontSize:13 }}>
              <strong style={{ color:'var(--accent)' }}>{editModal.batch_id_str || editModal.batch_id}</strong>
              <span style={{ color:'var(--text-secondary)', marginLeft:8 }}>
                {editModal.party} · {editModal.color} · {editModal.repair_kg} Kg
              </span>
            </div>
            <div className="form-group" style={{ marginBottom:12 }}>
              <label>Repair Kg</label>
              <input type="number" value={editData.repair_kg || ''}
                onChange={e => setEditData((p:any) => ({ ...p, repair_kg:parseFloat(e.target.value)||0 }))} />
            </div>
            <div className="form-group" style={{ marginBottom:14 }}>
              <label>Notes</label>
              <textarea value={editData.notes} rows={3}
                onChange={e => setEditData((p:any) => ({ ...p, notes:e.target.value }))} />
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <button className="primary" onClick={handleUpdate} disabled={saving}>
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button onClick={() => setEditModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {splitModal && (
        <div className="modal-overlay" onClick={() => setSplitModal(null)}>
          <div className="modal" style={{ maxWidth:620 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Split — {splitModal.batch_id_str}</span>
              <button className="small" onClick={() => setSplitModal(null)}>X</button>
            </div>
            <div style={{ background:'#FFF5F5', borderRadius:8, padding:'10px 14px',
              marginBottom:14, border:'1px solid #FCA5A5', fontSize:13 }}>
              <strong style={{ color:'#DC2626' }}>{splitModal.batch_id_str}</strong>
              <span style={{ marginLeft:8, color:'#374151' }}>
                {splitModal.color} · Repair: <strong>{splitModal.repair_kg} Kg</strong>
              </span>
              <div style={{ fontSize:11, color:'#6B7280', marginTop:4 }}>
                Original batch keeps its ID · New splits: {getSplitId(splitModal.batch_id_str, 1)}, {getSplitId(splitModal.batch_id_str, 2)}...
              </div>
            </div>
            <table style={{ width:'100%', borderCollapse:'collapse', marginBottom:12 }}>
              <thead>
                <tr style={{ background:'var(--bg-secondary)' }}>
                  {['BATCH ID','KG','MTR','TAKA','MACHINE',''].map(h => (
                    <th key={h} style={{ padding:'6px 8px', fontSize:11, textAlign:'left',
                      borderBottom:'1px solid var(--border-light)', fontWeight:700,
                      color:'var(--text-tertiary)', textTransform:'uppercase' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {splitParts.map((part, i) => (
                  <tr key={i} style={{ borderBottom:'1px solid var(--border-light)' }}>
                    <td style={{ padding:'6px 8px', fontSize:11, fontWeight:700, color:'#DC2626' }}>
                      {i === 0 ? splitModal.batch_id_str : getSplitId(splitModal.batch_id_str, i)}
                    </td>
                    {(['kg','mtr','taka'] as const).map(f => (
                      <td key={f} style={{ padding:'6px 8px' }}>
                        <input type="number" value={(part as any)[f] || ''}
                          onChange={e => setSplitParts(p => p.map((b,j) => j===i ? {...b,[f]:e.target.value} : b))}
                          style={{ width:75, padding:'4px 6px', fontSize:12,
                            border:'1px solid var(--border-medium)', borderRadius:4 }} />
                      </td>
                    ))}
                    <td style={{ padding:'6px 8px' }}>
                      <select value={part.machine_id || ''}
                        onChange={e => setSplitParts(p => p.map((b,j) => j===i ? {...b, machine_id:e.target.value} : b))}
                        style={{ padding:'4px 8px', fontSize:11, border:'1px solid var(--border-medium)',
                          borderRadius:4, minWidth:130 }}>
                        <option value="">— Machine —</option>
                        {machines.map((m:any) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding:'6px 8px' }}>
                      {splitParts.length > 2 && (
                        <button className="xs danger"
                          onClick={() => setSplitParts(p => p.filter((_,j) => j !== i))}>X</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display:'flex', gap:8, marginBottom:14 }}>
              <button className="small"
                onClick={() => setSplitParts(p => [...p, { kg:0, mtr:0, taka:0, machine_id:'' }])}>
                Add Batch
              </button>
              <button className="small"
                onClick={() => {
                  const total = parseFloat(splitModal.repair_kg) || 0
                  const per   = +(total / splitParts.length).toFixed(1)
                  setSplitParts(p => p.map(b => ({ ...b, kg: per })))
                }}>
                Auto-Balance
              </button>
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <button className="primary" onClick={saveSplits} disabled={saving}>
                {saving ? 'Saving...' : 'Save Splits'}
              </button>
              <button onClick={() => setSplitModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {assignModal && (
        <div className="modal-overlay" onClick={() => setAssignModal(null)}>
          <div className="modal" style={{ maxWidth:420 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Reassign — {assignModal.batch_id_str}</span>
              <button className="small" onClick={() => setAssignModal(null)}>X</button>
            </div>
            <div style={{ background:'var(--bg-secondary)', borderRadius:8, padding:'10px 14px', marginBottom:14, fontSize:13 }}>
              <strong>{assignModal.batch_id_str}</strong>
              <span style={{ marginLeft:8, color:'var(--text-secondary)' }}>
                {assignModal.party} · {assignModal.color} · {assignModal.repair_kg} Kg
              </span>
              <div style={{ fontSize:11, color:'#6B7280', marginTop:4 }}>
                Current Supervisor: <strong>{assignModal.supervisor || 'Unassigned'}</strong>
              </div>
            </div>
            <div className="form-group" style={{ marginBottom:16 }}>
              <label>Select New Supervisor</label>
              <select value={chosenSup} onChange={e => setChosenSup(e.target.value)}>
                <option value="">— Select Supervisor —</option>
                {supervisors.map((s:any) => (
                  <option key={s.id} value={s.name}>{s.name}</option>
                ))}
              </select>
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <button className="primary" onClick={doReassign} disabled={saving || !chosenSup}>
                {saving ? 'Saving...' : 'Reassign'}
              </button>
              <button onClick={() => setAssignModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
  </>)

  // ── Phone: card list (components/MobileRecordCards.tsx)
  if (isMobile) {
    return (
      <>
        <MobileRecordCards title="Repairing Orders" rows={filtered} idOf={r => r.id} onRefresh={load}
          tabs={[{ key: 'waiting', label: 'To split', match: r => r.batch_status === 'repairing' }, { key: 'done', label: 'Split done', match: r => r.batch_status !== 'repairing' }, { key: 'all', label: 'All', match: () => true }]}
          searchFields={r => [r.batch_id_str, r.sub_prod_no, r.order_number, r.party, r.color, r.article, r.supervisor]}
          head={r => ({
            title: r.batch_id_str || '-', subProd: r.sub_prod_no, line1: `${r.order_number} · ${r.party}`, line2: `${r.article} · ${r.color}`,
            big: String(r.repair_kg ?? ''), bigUnit: 'Kg repair', small: fmtDateTime(r.created_at),
            chip: r.batch_status === 'repairing' ? { text: 'Waiting to split', bg: '#FEF3C7', fg: '#92400E' } : { text: '✓ Split done', bg: '#DCFCE7', fg: '#166534' },
            edge: r.batch_status === 'repairing' ? '#D97706' : '#16A34A',
            tags: [{ text: r.source_type === 'fob' ? 'FOB' : r.source_type === 'reassign' ? 'Re-assign' : 'Faulty', bg: '#FEE2E2', fg: '#991B1B' }, { text: r.reprocess_type || '', bg: 'var(--bg-secondary)', fg: 'var(--text-secondary)' },
                   { text: `👷 ${r.supervisor || 'unassigned'}`, bg: '#E0E7FF', fg: '#3730A3' }].filter(t => t.text) })}
          details={r => [['Repair mtr', r.repair_mtr], ['Repair taka', r.repair_taka], ['Batch kg', r.batch_kg], ['Machine', r.machine], ['Route', (r.process_route || r.batch_route || []).join(' → ')], ['Lab No.', r.lab_no], ['Challan', r.challan_no], ['GSM', r.gsm], ['Finish', r.type_of_finish], ['Notes', r.notes]]}
          actions={r => (<>
            {r.batch_status === 'repairing' && r.status === 'In Repair' && <button className="edit-only" onClick={() => openSplitModal(r)} disabled={saving} style={mbtn('var(--bg-primary)', 'var(--accent)', 'var(--accent)')}>✂ Split</button>}
            {r.batch_status === 'repairing' && r.status === 'In Repair' && <button className="edit-only" onClick={() => doFullSplit(r)} disabled={saving} style={mbtn('#7C3AED', '#fff')}>▶ Full Split</button>}
            <button className="edit-only" onClick={() => { setAssignModal(r); setChosenSup(r.supervisor || '') }} disabled={saving} style={mbtn('#FFFBEB', '#92400E', '#D97706')}>👤 Reassign</button>
            <button className="edit-only" onClick={() => { setEditModal(r); setEditData({ notes: r.notes || '', repair_kg: r.repair_kg }) }} style={mbtn('var(--bg-primary)', 'var(--text-primary)', 'var(--border-medium)')}>Edit</button>
            <button className="edit-only" onClick={() => handleDelete(r)} disabled={saving} style={mbtn('var(--bg-primary)', '#DC2626', '#DC2626', true)} title="Send this fabric back to the Faulty / FOB page">↩ Undo reprocess</button>
          </>)}
          batchLink={r => r.batch_id_str && r.batch_id_str !== '-' ? `/batches/${encodeURIComponent(r.batch_id_str)}` : null} />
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
  const waiting = (r: any) => r.batch_status === 'repairing'
  // split only after the new route + machine were assigned in the supervisor's Repair Queue
  const assigned = (r: any) => r.status === 'In Repair'
  const columns: RGCol[] = [
    { key: 'created_at', label: 'Created', width: 128, render: r => <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.created_at)}</span>, text: r => fmtDateTime(r.created_at) },
    { key: 'batch_id_str', label: 'Repair batch', width: 190, render: r => <>{batchCell(r)}<div className="ord-tiny">{r.reprocess_type === 'partial' ? 'partial' : r.reprocess_type || ''}</div></>, text: r => `${r.batch_id_str} ${r.sub_prod_no || ''} ${r.party} ${r.reprocess_type || ''}` },
    ...extra([['order_number','Order #',120],['sub_prod_no','Sub Prod No.',120],['party','Party',120],['sub_party','Sub Party',110],['article','Article',110]]),
    { key: 'color', label: 'Colour', width: 120, render: r => <b>{r.color}</b> },
    ...extra([['blend','Blend',70],['gsm','GSM',60],['lab_no','Lab No.',90],['challan_no','Challan No.',100]]),
    { key: 'repair_kg', label: 'Repair kg', width: 84, num: true, render: r => <b>{r.repair_kg}</b> },
    ...extra([['repair_mtr','Repair mtr',90],['repair_taka','Repair taka',90]]),
    ...extra([['type_of_finish','Finish',100],['type_of_packing','Packing',90],['supervisor','Supervisor',110],['machine','Machine',150]]),
    { key: 'source_type', label: 'From', width: 160, render: r => r.source_type === 'reassign' ? 'Started again (re-assigned)'
        : <>{r.source_type === 'fob' ? 'FOB' : 'Faulty'}{r.source_process ? ` at ${nm(r.source_process)}` : ''}{lnk(r.source_type === 'fob' ? '/fob' : '/faulty', r.source_type === 'fob' ? 'FOB' : 'Faulty')}</>,
      text: r => `${r.source_type} ${nm(r.source_process)}` },
    { key: 'notes', label: 'Reason', width: 140 },
    { key: 'process_route', label: 'New route', width: 190, render: r => (r.process_route || []).length ? <span style={{ color: '#2563EB', fontWeight: 600, fontSize: 12 }}>{(r.process_route || []).join('/')}</span> : <span className="ord-nil">not assigned yet</span>,
      text: r => (r.process_route || []).join('/') },
    { key: 'status', label: 'Status · where now', width: 250, render: r => waiting(r)
        ? (assigned(r) ? <><span className="spl-stg wait">Ready to split</span> <span className="ord-tiny">route + machine assigned</span></>
          : <><span className="spl-stg bad">Waiting for route + machine</span> <span className="ord-tiny">not assigned yet</span></>)
        : <><span className="spl-stg ok">✓ Split done</span> <span className="ord-tiny">{r.batch_status === 'pending' ? 'not sent yet' : r.batch_status === 'in-process' ? `now at ${nm(r.batch_current)}` : r.batch_status === 'done' ? 'completed' : String(r.batch_status || '')}</span></>,
      text: r => waiting(r) ? (assigned(r) ? 'ready to split' : 'waiting for route machine') : `split done ${r.batch_status} ${nm(r.batch_current)}` },
    { key: 'actions', label: 'Actions', width: 330, text: () => '', render: r => (
      <div style={acts}>
        {waiting(r) && !assigned(r) && (r.supervisor && r.supervisor !== '-'
          ? <a href={`/supervisor/${encodeURIComponent(r.supervisor)}`} className="spl-stg bad" style={{ textDecoration: 'none', whiteSpace: 'normal' }} title="Split is locked until the new process route and machine are assigned">🔒 Assign route + machine first — {r.supervisor}&apos;s Repair Queue ›</a>
          : <span className="spl-stg bad" style={{ whiteSpace: 'normal' }}>🔒 Pick a supervisor (Reassign), then assign route + machine</span>)}
        {waiting(r) && assigned(r) && <button className="edit-only" onClick={() => openSplitModal(r)} disabled={saving} style={rgBtn('blue')}>✂ Split</button>}
        {waiting(r) && assigned(r) && <button className="edit-only" onClick={() => doFullSplit(r)} disabled={saving} style={rgBtn('purple')}>▶ Full Split</button>}
        <button className="edit-only" onClick={() => { setAssignModal(r); setChosenSup(r.supervisor || '') }} disabled={saving} style={rgBtn('grey')}>👤 Reassign</button>
        <button className="edit-only" onClick={() => { setEditModal(r); setEditData({ notes: r.notes || '', repair_kg: r.repair_kg }) }} style={rgBtn('grey')}>Notes</button>
        {waiting(r) && <button className="edit-only" onClick={() => handleDelete(r)} disabled={saving} style={rgBtn('grey')} title="Send this fabric back to the Faulty / FOB page">↩ Undo reprocess</button>}
      </div>) },
  ]
  return (
    <>
      <RecordGrid code="R" color="#D97706" title="Repairing Order" subtitle="Fabric sent for repair from Faulty / FOB · give it a route and Split — it then runs like a new batch"
        kpis={[{ label: 'To assign', value: records.filter(r => waiting(r) && !assigned(r)).length, color: '#B91C1C' }, { label: 'Ready to split', value: records.filter(r => waiting(r) && assigned(r)).length, color: '#B45309' }, { label: 'Split done', value: records.filter(r => !waiting(r)).length, color: '#047857' },
          { label: 'Repair kg waiting', value: Math.round(records.filter(waiting).reduce((t, r) => t + (parseFloat(r.repair_kg) || 0), 0)).toLocaleString('en-IN') }]}
        tabs={[{ key: 'waiting', label: 'To split', match: waiting }, { key: 'done', label: 'Split done', match: r => !waiting(r) }, { key: 'all', label: 'All', match: () => true }]}
        defaultTab="waiting" rows={records} columns={columns} idOf={r => r.id} prefPage="repairing-order"
        searchFields={r => [r.order_number, r.party, r.batch_id_str, r.sub_prod_no, r.color, r.article, r.notes]}
        onRefresh={load} toast={toast} legend="A repair batch needs its new route and machine (supervisor's Repair Queue) before it can be split · Split = several batches · Full Split = one batch · Undo reprocess sends the fabric back to Faulty / FOB (only before the split)" emptyText="No repairing orders." />
      {modals}
    </>
  )
}
