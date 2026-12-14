'use client'

import { useEffect, useState, useCallback } from 'react'
import { usePageEdit } from '@/components/PageGuard'
import { labApi, labPost, IssuesModal, fmtDateTime, genIssueId , ScopeTag, useMyScope, LabRefresh, LAB_FASTNESS_TYPES, LAB_LIGHT_SOURCE } from '../_shared'
import { usePermission } from '@/lib/permissions'
import { RequestLink, IndentLink } from '../_panel'
import LabBar, { useLabBar } from '@/components/LabBar'
import Link from 'next/link'
import LabHeader, { Chip, type Kpi } from '@/components/lab/LabHeader'
import RowMenu from '@/components/lab/RowMenu'
import Icon from '@/components/lab/icons'

export default function LabRequestedPage() {
  const scopeMine = useMyScope()
  const { canEdit } = usePageEdit()
  // restricted login (unit / party / branch) or View-only: Lab's buttons are hidden
  const myScope = scopeMine || !canEdit
  const [requests, setRequests] = useState<any[]>([])
  const [indents,  setIndents]  = useState<any[]>([])
  const [issues,   setIssues]   = useState<any[]>([])
  const [loading,  setLoading]  = useState(true)
  const [saving,   setSaving]   = useState(false)
  const [toast,    setToast]    = useState('')
  const [issuesModal, setIssuesModal] = useState<string|null>(null)
  const [busyIds,  setBusyIds]  = useState<Set<string>>(new Set())   // rows being saved (only these wait)
  const [picked,   setPicked]   = useState<Set<string>>(new Set())   // ticked rows for the bulk buttons

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  // ── A4: edit / cancel / undo before Lab FMS ("Lab — edit / cancel requests") ──
  const editPerm = usePermission('/lab/edit-requests')
  const indentPerm = usePermission('/lab/indent')
  const canFix = editPerm.isAdmin || editPerm.canEdit
  const [editModal, setEditModal] = useState<any>(null)
  const [editForm, setEditForm] = useState<any>({})
  const [cancelModal, setCancelModal] = useState<any>(null)
  const [cancelForm, setCancelForm] = useState({ reason: '', note: '' })
  const [a4Msg, setA4Msg] = useState('')
  const [a4Busy, setA4Busy] = useState(false)
  const openEdit = (r: any) => { setA4Msg(''); setEditModal(r); setEditForm({ yarnDesign: r.yarn_design || '', shadePantone: r.shade_pantone || '', fastnessType: r.fastness_type || '',
    fastnessRemark: r.fastness_remark || '', lightSource: r.light_source || '', lightSourceOther: r.light_source_other || '', otherRemark: r.other_remark || '' }) }
  const saveEdit = async () => {
    setA4Busy(true); setA4Msg('')
    try {
      const res = await labPost({ action: 'edit_request', id: editModal.id, ...editForm })
      if (!res.ok) { setA4Msg(res.error || 'Not saved'); return }
      if (res.data) setRequests(prev => prev.map(x => x.id === editModal.id ? { ...x, ...res.data } : x))
      showToast(res.unchanged ? 'Nothing changed' : `✓ ${editModal.id} updated`); setEditModal(null)
    } finally { setA4Busy(false) }
  }
  const saveCancel = async () => {
    if (!cancelForm.reason) { setA4Msg('Choose why it is cancelled.'); return }
    if (cancelForm.reason === 'Other' && !cancelForm.note.trim()) { setA4Msg('Write why.'); return }
    setA4Busy(true); setA4Msg('')
    try {
      const res = await labPost({ action: 'cancel_request', id: cancelModal.id, ...cancelForm })
      if (!res.ok) { setA4Msg(res.error || 'Not cancelled'); return }
      setRequests(prev => prev.map(x => x.id === cancelModal.id ? { ...x, cancelled: true, cancelled_at: res.at, cancelled_by: res.by, cancel_reason: cancelForm.reason, cancel_note: cancelForm.note, cancel_seen_at: null } : x))
      setPicked(prev => { const n = new Set(prev); n.delete(cancelModal.id); return n })
      showToast(`✓ ${cancelModal.id} cancelled — its LabDIP is free again`); setCancelModal(null)
    } finally { setA4Busy(false) }
  }
  const markSeen = async (ids: string[]) => {
    const res = await labPost({ action: 'cancel_seen', ids })
    if (!res.ok) { alert('Not saved: ' + (res.error || '')); return }
    setRequests(prev => prev.filter(x => !ids.includes(x.id)))
  }
  const undoTick = async (r: any, field: 'sample_received' | 'parameters_ok') => {
    if (!confirm(`Untick ${field === 'sample_received' ? 'Sample Received' : 'Parameters OK'} on ${r.id}?`)) return
    const res = await labPost({ action: 'undo_tick', id: r.id, field })
    if (!res.ok) { alert('Not undone: ' + (res.error || '')); load(true); return }
    setRequests(prev => prev.map(x => x.id === r.id ? { ...x, [field]: false, [`${field}_at`]: null, [`${field}_by`]: null } : x))
  }
  const deleteReq = async (r: any) => {
    if (!confirm(`Delete ${r.id} for good? Only for a request made by mistake — usually Cancel is better. It stays in the Audit Log.`)) return
    const res = await labPost({ action: 'delete_request', id: r.id })
    if (!res.ok) { alert('Not deleted: ' + (res.error || '')); return }
    setRequests(prev => prev.filter(x => x.id !== r.id)); showToast(`✓ ${r.id} deleted`)
  }

  const bar = useLabBar('requested')
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [reqRes, issRes, indRes] = await Promise.all([
        labApi({ type: 'requests', recheck: '0', view: 'requested' }),
        labApi({ type: 'issues' }),
        labApi({ type: 'indents' }),
      ])
      if (reqRes.ok) setRequests(reqRes.data || [])
      if (issRes.ok) setIssues(issRes.data  || [])
      if (indRes.ok) setIndents(indRes.data || [])
    } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    load()
    const h = () => load(true)
    window.addEventListener('dyeflow-db-updated', h)
    return () => window.removeEventListener('dyeflow-db-updated', h)
  }, [load])

  const pending = requests.filter(r => !r.confirmed)          // incl. cancelled ones Lab has not marked Seen (red)
  const live = pending.filter(r => !r.cancelled)
  const view = bar.apply(pending, indents)
  const filtered = view.all

  const pickedShown = filtered.filter(r => picked.has(r.id))
  const allPicked = view.rows.some(r => !r.cancelled) && view.rows.filter(r => !r.cancelled).every(r => picked.has(r.id))
  const togglePick = (id: string) => setPicked(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })

  const openCount = (reqId: string) => issues.filter(i => i.request_id === reqId && !i.solved).length

  const indentById = (id: string) => indents.find(ind => ind.id === id)

  // Two independent confirmations — request only moves to FMS once BOTH are
  // marked. No window.confirm dialog here (matches Greige Register's ERP✓/
  // Sikka✓ one-click pattern, and avoids the confirm-shadowing class of bug).
  // Tick at once on screen, save in the background (no full reload): only the
  // rows being saved wait, every other button stays usable. Works for one row
  // or for all ticked rows. A failed save puts the rows back.
  const mark = async (field: 'sample_received' | 'parameters_ok', ids: string[]) => {
    ids = ids.filter(x => !busyIds.has(x) && !requests.find(r => r.id === x)?.[field] && !requests.find(r => r.id === x)?.cancelled)
    if (!ids.length) return
    const at = new Date().toISOString()
    const before = new Map(requests.filter(r => ids.includes(r.id)).map(r => [r.id, r]))
    setRequests(prev => prev.map(r => ids.includes(r.id) ? { ...r, [field]: true, [`${field}_at`]: at } : r))
    setBusyIds(prev => new Set([...prev, ...ids]))
    setPicked(prev => { const n = new Set(prev); ids.forEach(x => n.delete(x)); return n })
    try {
      const res = await labPost({ action: field === 'sample_received' ? 'mark_sample_received' : 'mark_parameters_ok', ids })
      if (!res.ok) {
        setRequests(prev => prev.map(r => before.get(r.id) || r))
        alert('Not saved: ' + (res.error || 'Unknown error')); return
      }
      const moved = new Set<string>(res.movedIds || [])
      const blocked: string[] = res.blockedIds || []
      setRequests(prev => prev.map(r => !ids.includes(r.id) ? r
        : { ...r, [`${field}_at`]: res.at || at, [`${field}_by`]: res.by || null, ...(moved.has(r.id) ? { confirmed: true, confirmed_at: res.at || at } : {}) }))
      const label = field === 'sample_received' ? 'Sample Received' : 'Parameters OK'
      showToast(`✓ ${label}${ids.length > 1 ? ` · ${ids.length} requests` : ''}${moved.size ? ` — ${moved.size} moved to FMS (both done)` : ''}` +
        (blocked.length ? ` · ⚠ ${blocked.length} stay here — open issue (${blocked.slice(0, 3).join(', ')}${blocked.length > 3 ? '…' : ''})` : ''))
    } catch {
      setRequests(prev => prev.map(r => before.get(r.id) || r))
      alert('Not saved: network error')
    } finally {
      setBusyIds(prev => { const n = new Set(prev); ids.forEach(x => n.delete(x)); return n })
    }
  }
  const markSampleReceived = (id: string) => mark('sample_received', [id])
  const markParametersOk  = (id: string) => mark('parameters_ok', [id])

  const toggleIssue = async (id: string) => {
    const r = await labPost({ action: 'toggle_issue', id, solved: !issues.find((i: any) => i.id === id)?.solved })
    if (!r.ok) { alert('Not saved: ' + (r.error || 'Unknown error')); return }
    const res = await labApi({ type: 'issues' })
    if (res.ok) setIssues(res.data || [])
    // the last open issue solved → a request with both ticks moves to FMS now
    if (r.movedToFms) {
      const moved = new Set<string>(r.movedIds || [])
      setRequests(prev => prev.map(x => moved.has(x.id) ? { ...x, confirmed: true } : x))
      showToast(`✓ Issue solved — ${[...moved].join(', ')} moved to Lab FMS`)
    }
  }

  const addIssue = async (requestId: string, desc: string, priority: string) => {
    // the issue number is given by the server
    const r = await labPost({ action: 'create_issue', requestId, description: desc, priority })
    if (!r.ok) { alert('Issue NOT raised: ' + (r.error || 'Unknown error')); return }
    const res = await labApi({ type: 'issues' })
    if (res.ok) setIssues(res.data || [])
    showToast(`✓ Issue ${r.id || ''} raised`)
  }

  const today = live.filter(r => new Date(r.created_at).toDateString() === new Date().toDateString()).length
  const openTotal = issues.filter(i => !i.solved && pending.some(r => r.id === i.request_id)).length

  const kpis: Kpi[] = [{ label: 'pending', value: live.length }]
  if (pending.length > live.length) kpis.push({ label: 'cancelled — to see', value: pending.length - live.length, tone: 'bad' })
  kpis.push({ label: 'made today', value: today }, { label: 'open issues', value: openTotal, tone: openTotal ? 'warn' : undefined })
  const nil = <span className="nil">—</span>

  // Only blank the page on the true first load; actions here call load()
  // again afterward, which would otherwise wipe the whole page every time.
  if (loading && requests.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>Loading…</div>
  )

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <ScopeTag />
      <LabHeader title="Lab Requested" flow="requested"
        sub="New lab requests waiting for check-in. Tick Sample Received and Parameters OK — with both, the request moves to Lab FMS."
        kpis={kpis}
        actions={(indentPerm.isAdmin || indentPerm.canEdit) && <Link href="/lab/indent" className="lab-btn primary"><Icon name="plus" size={15} />New Indent</Link>} />

      {toast && (
        <div style={{ background: 'var(--success-light)', color: 'var(--success)',
          border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px',
          marginBottom: 10, fontSize: 13, fontWeight: 600 }}>{toast}</div>
      )}

      <LabBar bar={bar} view={view} name="Lab Requested">
        {!myScope && pickedShown.length > 0 && <>
          <span style={{ fontSize: 12, fontWeight: 600, marginLeft: 8 }}>{pickedShown.length} selected</span>
          <button className="small primary" disabled={!pickedShown.some(r => !r.sample_received)}
            onClick={() => mark('sample_received', pickedShown.map(r => r.id))}>✓ Sample Received ({pickedShown.filter(r => !r.sample_received).length})</button>
          <button className="small primary" disabled={!pickedShown.some(r => !r.parameters_ok)}
            onClick={() => mark('parameters_ok', pickedShown.map(r => r.id))}>✓ Parameters OK ({pickedShown.filter(r => !r.parameters_ok).length})</button>
          <button className="xs" onClick={() => setPicked(new Set())}>Clear</button>
        </>}
        <button className="small" onClick={() => load()}>⟳</button>
      </LabBar>

      <LabRefresh load={() => load(true)} enabled={busyIds.size === 0} />
      <div className="lab-table-wrap lab-new" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 10, overflow: 'auto' }}>
        {filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-tertiary)', fontSize: 14 }}>
            No pending requests.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1400 }}>
            <thead>
              <tr>
                <th className="stk0" style={{ padding: '9px 8px', borderBottom: '1px solid var(--border-light)', width: 38, minWidth: 38, boxSizing: 'border-box' }}>
                  <input type="checkbox" checked={allPicked} title="Select all shown" style={{ width: 'auto', margin: 0, cursor: 'pointer' }}
                    onChange={e => setPicked(e.target.checked ? new Set(view.rows.filter(r => !r.cancelled).map(r => r.id)) : new Set())} />
                </th>
                {['Lab Request No','Indent No','Date','Unit','Party','Quality','Request Given By','Order Status','Branch','Light Source','Yarn Design','Shade/Pantone','Fastness','Fastness Remark','Other Remark','Issues','Sample Received','Parameters OK','Actions'].map(h => (
                  <th key={h} className={h === 'Lab Request No' ? 'stk1' : undefined} style={{ padding: '9px 12px', textAlign: 'left', fontSize: 10,
                    fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase',
                    letterSpacing: '0.05em', borderBottom: '1px solid var(--border-light)',
                    whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((r, i) => {
                const ind = indentById(r.indent_id)
                return (
                <tr key={r.id} className={picked.has(r.id) ? 'sel' : undefined} data-keep={r.cancelled ? '' : undefined} style={{
                  background: r.cancelled ? '#FEE2E2' : undefined,
                  borderBottom: '1px solid var(--border-light)', ...(r.cancelled ? { boxShadow: 'inset 4px 0 0 #DC2626' } : {}) }}>
                  <td className="stk0" style={{ padding: '10px 8px' }}>
                    {!r.cancelled && <input type="checkbox" checked={picked.has(r.id)} onChange={() => togglePick(r.id)} style={{ width: 'auto', margin: 0, cursor: 'pointer' }} />}
                  </td>
                  <td className="stk1" style={{ ...td, fontWeight: 600 }}><RequestLink id={r.id} /></td>
                  <td style={td}><IndentLink id={r.indent_id} /></td>
                  <td style={{ ...td, fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.created_at)}</td>
                  <td style={td}>{r.unit || nil}</td>
                  <td style={{ ...td, fontWeight: 500 }}>{r.party || nil}</td>
                  <td style={td}>{r.quality || nil}</td>
                  <td style={td}>{ind?.request_given_by || nil}</td>
                  <td style={td}>{ind?.order_status ? <Chip tone={ind.order_status === 'Order Pending' ? 'info' : 'neutral'}>{ind.order_status}</Chip> : nil}</td>
                  <td style={td}>{ind?.branch || nil}</td>
                  <td style={td}>{r.light_source === 'Other' ? (r.light_source_other || 'Other') : (r.light_source || nil)}</td>
                  <td style={td}>{r.yarn_design || nil}</td>
                  <td style={td}>{r.shade_pantone || nil}</td>
                  <td style={td}>{r.fastness_type ? <Chip tone={/high/i.test(r.fastness_type) ? 'violet' : 'neutral'}>{r.fastness_type}</Chip> : nil}</td>
                  <td style={{ ...td, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.fastness_remark || nil}</td>
                  <td style={{ ...td, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.other_remark || nil}</td>
                  <td style={td}>
                    {openCount(r.id) > 0 ? <Chip tone="bad" icon="alert">{openCount(r.id)} open</Chip> : <Chip tone="ok" icon="check">Clear</Chip>}
                    {openCount(r.id) > 0 && (
                      <div style={{ fontSize: 10, color: 'var(--warning)', marginTop: 3, whiteSpace: 'nowrap' }}
                        title="A request with an open issue does not move to Lab FMS">
                        {r.sample_received && r.parameters_ok ? '⚠ Waiting — solve issue' : 'Blocks move to FMS'}
                      </div>
                    )}
                  </td>
                  {r.cancelled ? (
                  <td colSpan={3} style={{ ...td, color: '#991B1B' }}>
                    <b>✕ Cancelled</b> — {r.cancel_reason}{r.cancel_note ? `: ${r.cancel_note}` : ''}
                    <div style={{ fontSize: 11 }}>{[r.cancelled_by, fmtDateTime(r.cancelled_at)].filter(Boolean).join(' · ')}</div>
                    {!myScope && <button className="lab-btn sm" style={{ marginTop: 4 }} onClick={() => markSeen([r.id])} title="Lab has seen it — the row leaves this page">✓ Seen</button>}
                  </td>) : <>
                  <td style={td}>
                    {r.sample_received ? (
                      <span className="lab-done" title={r.sample_received_by ? `by ${r.sample_received_by}` : undefined} style={{ fontSize: 12, opacity: busyIds.has(r.id) ? 0.6 : 1 }}><Icon name="check" size={13} />{busyIds.has(r.id) ? 'saving…' : fmtDateTime(r.sample_received_at)}</span>
                    ) : (
                      myScope ? <span className="nil" style={{ fontSize: 12 }}>Pending</span> : <button className="lab-btn sm primary" onClick={() => markSampleReceived(r.id)}>Sample Received</button>
                    )}
                  </td>
                  <td style={td}>
                    {r.parameters_ok ? (
                      <span className="lab-done" title={r.parameters_ok_by ? `by ${r.parameters_ok_by}` : undefined} style={{ fontSize: 12, opacity: busyIds.has(r.id) ? 0.6 : 1 }}><Icon name="check" size={13} />{busyIds.has(r.id) ? 'saving…' : fmtDateTime(r.parameters_ok_at)}</span>
                    ) : (
                      myScope ? <span className="nil" style={{ fontSize: 12 }}>Pending</span> : <button className="lab-btn sm primary" onClick={() => markParametersOk(r.id)}>Parameters OK</button>
                    )}
                  </td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <button className="lab-btn sm" onClick={() => setIssuesModal(r.id)}><Icon name="msg" size={14} />Issues</button>
                      <RowMenu items={[
                        { label: 'Edit request', icon: 'pencil', hidden: !canFix, onClick: () => openEdit(r) },
                        { label: 'Print card', icon: 'printer', onClick: () => window.open(`/lab/cards?ids=${encodeURIComponent(r.id)}`, '_blank') },
                        { label: 'Undo Sample Received', icon: 'undo', hidden: !(canFix && !myScope && r.sample_received && !busyIds.has(r.id)), onClick: () => undoTick(r, 'sample_received') },
                        { label: 'Undo Parameters OK', icon: 'undo', hidden: !(canFix && !myScope && r.parameters_ok && !busyIds.has(r.id)), onClick: () => undoTick(r, 'parameters_ok') },
                        { label: 'Cancel request', icon: 'xcircle', danger: true, divider: true, hidden: !canFix, onClick: () => { setA4Msg(''); setCancelForm({ reason: '', note: '' }); setCancelModal(r) } },
                        { label: 'Delete (made by mistake)', icon: 'trash', danger: true, hidden: !editPerm.isAdmin, onClick: () => deleteReq(r) },
                      ]} />
                    </div>
                  </td></>}
                </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(null)}>
          <div className="modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><span className="modal-title">✎ Edit {editModal.id}</span><button className="small" onClick={() => setEditModal(null)}>✕</button></div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>{editModal.unit} · {editModal.party} · {editModal.quality} — editable until it moves to Lab FMS. Every change is kept in the request's history.</div>
            <div className="form-grid" style={{ marginBottom: 10 }}>
              <div className="form-group"><label>Yarn Design *</label><input value={editForm.yarnDesign} onChange={e => setEditForm((p: any) => ({ ...p, yarnDesign: e.target.value }))} /></div>
              <div className="form-group"><label>Shade / Pantone *</label><input value={editForm.shadePantone} onChange={e => setEditForm((p: any) => ({ ...p, shadePantone: e.target.value }))} /></div>
              <div className="form-group"><label>Fastness Type *</label><select value={editForm.fastnessType} onChange={e => setEditForm((p: any) => ({ ...p, fastnessType: e.target.value }))}>
                <option value="">Choose</option>{LAB_FASTNESS_TYPES.map(o => <option key={o} value={o}>{o}</option>)}</select></div>
              <div className="form-group"><label>Fastness Remark</label><input value={editForm.fastnessRemark} onChange={e => setEditForm((p: any) => ({ ...p, fastnessRemark: e.target.value }))} /></div>
              <div className="form-group"><label>Light Source *</label><select value={editForm.lightSource} onChange={e => setEditForm((p: any) => ({ ...p, lightSource: e.target.value }))}>
                <option value="">Choose</option>{LAB_LIGHT_SOURCE.map(o => <option key={o} value={o}>{o}</option>)}</select></div>
              {editForm.lightSource === 'Other' && <div className="form-group"><label>Other Light Source *</label><input value={editForm.lightSourceOther} onChange={e => setEditForm((p: any) => ({ ...p, lightSourceOther: e.target.value }))} /></div>}
            </div>
            <div className="form-group" style={{ marginBottom: 10 }}><label>Other Remark</label><input value={editForm.otherRemark} onChange={e => setEditForm((p: any) => ({ ...p, otherRemark: e.target.value }))} /></div>
            {a4Msg && <div style={{ fontSize: 12, color: '#B91C1C', fontWeight: 600, marginBottom: 8 }}>⚠ {a4Msg}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setEditModal(null)}>Cancel</button>
              <button className="primary" disabled={a4Busy} onClick={saveEdit}>{a4Busy ? 'Saving…' : '✓ Save changes'}</button>
            </div>
          </div>
        </div>
      )}

      {cancelModal && (
        <div className="modal-overlay" onClick={() => setCancelModal(null)}>
          <div className="modal" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><span className="modal-title">Cancel {cancelModal.id}?</span><button className="small" onClick={() => setCancelModal(null)}>✕</button></div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>{cancelModal.party} · {cancelModal.shade_pantone}. The row turns red on Lab Requested until Lab clicks Seen; its LabDIP on the indent is free again; open issues on it are closed.</div>
            <div className="form-group" style={{ marginBottom: 10 }}><label>Why *</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{['Programme Cancel', 'Duplicate', 'Wrong entry', 'Other'].map(o =>
                <button key={o} className={cancelForm.reason === o ? 'small primary' : 'small'} onClick={() => setCancelForm(p => ({ ...p, reason: o }))}>{o}</button>)}</div></div>
            <div className="form-group" style={{ marginBottom: 10 }}><label>Note{cancelForm.reason === 'Other' ? ' *' : ''}</label>
              <input value={cancelForm.note} placeholder={cancelForm.reason === 'Duplicate' ? 'e.g. same as LR-0142' : 'Optional'} onChange={e => setCancelForm(p => ({ ...p, note: e.target.value }))} /></div>
            {a4Msg && <div style={{ fontSize: 12, color: '#B91C1C', fontWeight: 600, marginBottom: 8 }}>⚠ {a4Msg}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setCancelModal(null)}>Keep it</button>
              <button className="primary" style={{ background: '#DC2626', borderColor: '#DC2626' }} disabled={a4Busy} onClick={saveCancel}>{a4Busy ? 'Cancelling…' : '✕ Cancel request'}</button>
            </div>
          </div>
        </div>
      )}

      {issuesModal && (
        <IssuesModal requestId={issuesModal} onClose={() => setIssuesModal(null)}
          allIssues={issues} onToggle={toggleIssue}
          onAdd={(desc, pri) => addIssue(issuesModal, desc, pri)} />
      )}
    </div>
  )
}

const td: React.CSSProperties = { padding: '10px 12px', fontSize: 12, color: 'var(--text-primary)' }
