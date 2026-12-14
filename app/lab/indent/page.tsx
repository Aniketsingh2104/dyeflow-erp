'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import {
  labApi, labPost, StatCard, IssuesModal,
  LAB_ORDER_STATUS, LAB_FASTNESS_TYPES, LAB_LIGHT_SOURCE,
  genIndentId, genRequestId, genIssueId, fmtDateTime,
  ScopeTag, useMyScope, LabRefresh } from '../_shared'
import LabBar, { useLabBar } from '@/components/LabBar'
import { compressImage, imageUrl, fmtKB } from '@/lib/imageCompress'
import SuggestInput from '@/components/SuggestInput'
import { labNoKey } from '@/lib/labNo'

// party match: letters + digits only (same as the server — lib/labMasters.ts)
const partyKey = (v: any) => labNoKey(String(v ?? '').replace(/\s+/g, ' ').trim())

const BLANK_INDENT = {
  unit: '', partyName: '', quality: '', numberOfLabDip: '',
  requestGivenBy: '', requestGivenById: '', orderStatus: '', branch: '',
  remarks: '', requestImage: '',
}

const BLANK_REQUEST = {
  yarnDesign: '', shadePantone: '', fastnessType: '', fastnessRemark: '', otherRemark: '',
  lightSource: '', lightSourceOther: '',
}

export default function LabIndentPage() {
  const myScope = useMyScope()   // restricted login (unit / party / branch): Lab-only buttons hidden
  const [indents,   setIndents]   = useState<any[]>([])
  const [requests,  setRequests]  = useState<any[]>([])
  const [issues,    setIssues]    = useState<any[]>([])
  const [customers, setCustomers] = useState<string[]>([])
  const [units,     setUnits]     = useState<any[]>([])
  const [members,   setMembers]   = useState<any[]>([])
  const [masterErr, setMasterErr] = useState('')
  const [personText, setPersonText] = useState('')
  const [imgBusy,   setImgBusy]   = useState('')
  const [loading,   setLoading]   = useState(true)
  const [saving,    setSaving]    = useState(false)
  const [toast,     setToast]     = useState('')

  // Modals
  const [indentModal,  setIndentModal]  = useState(false)
  const [requestModal, setRequestModal] = useState<any>(null) // selected indent
  const [issuesModal,  setIssuesModal]  = useState<string|null>(null) // requestId
  const [editingId,    setEditingId]    = useState('')
  const [form,         setForm]         = useState({ ...BLANK_INDENT })
  const [reqForm,      setReqForm]      = useState({ ...BLANK_REQUEST })
  const fileRef = useRef<HTMLInputElement>(null)

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  const bar = useLabBar('indent')
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [res, custRes, mRes] = await Promise.all([
        labApi(),
        fetch('/api/customers', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/lab-masters', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' })),
      ])
      if (mRes.ok) { setUnits(mRes.units || []); setMembers(mRes.members || []); setMasterErr('') }
      else setMasterErr(mRes.error || 'Branch & Unit Master could not be loaded')
      if (res.ok) { setIndents(res.indents || []); setRequests(res.requests || []) }
      const allIssuesRes = await labApi({ type: 'issues' })
      if (allIssuesRes.ok) setIssues(allIssuesRes.data || [])
      const custNames = (custRes.data || []).map((c: any) => c.name || c).filter(Boolean)
      setCustomers(custNames)
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const reqCount   = (indentId: string) => requests.filter(r => r.indent_id === indentId).length
  const pendingCnt = (indent: any) => {
    if (indent.closed) return 0
    return Math.max(0, (parseInt(indent.num_lab_dip) || 0) - reqCount(indent.id))
  }
  const openIssues = (reqId: string) => issues.filter(i => i.request_id === reqId && !i.solved).length

  const stats = {
    total:    indents.length,
    today:    indents.filter(i => new Date(i.created_at).toDateString() === new Date().toDateString()).length,
    withImg:  indents.filter(i => i.request_image).length,
    pending:  indents.reduce((s, i) => s + pendingCnt(i), 0),
  }

  // ── Save indent ────────────────────────────────────────────────────────────

  const saveIndent = async () => {
    if (!form.requestGivenById) { alert('Pick "Request Given By" from the list (Branch & Unit Master).'); return }
    if (!form.unit || !form.partyName.trim() || !form.quality.trim() ||
        !form.numberOfLabDip || !form.orderStatus) {
      alert('Please fill all required fields.'); return
    }
    if (imgBusy) { alert('Wait — the image is still uploading.'); return }
    setSaving(true)
    try {
      if (editingId) {
        const res = await labPost({ action: 'update_indent', id: editingId, ...form })
        if (!res.ok) { alert('Error: ' + res.error); return }
        showToast('✓ Indent updated')
      } else {
        // the indent number is given by the server
        const res = await labPost({ action: 'create_indent', ...form })
        if (!res.ok) { alert('Error: ' + res.error); return }
        showToast(`✓ Indent ${res.id || ''} created`)
      }
      setIndentModal(false)
      setEditingId('')
      setForm({ ...BLANK_INDENT })
      load()
    } finally { setSaving(false) }
  }

  const closeIndent = async (id: string) => {
    if (!confirm('Close this indent? No further requests can be added.')) return
    await labPost({ action: 'update_indent', id, closed: true })
    showToast('✓ Indent closed')
    load()
  }

  // ── Save request ───────────────────────────────────────────────────────────

  const saveRequest = async () => {
    if (!reqForm.yarnDesign.trim() || !reqForm.shadePantone.trim() || !reqForm.fastnessType || !reqForm.lightSource) {
      alert('Please fill all required fields.'); return
    }
    if (reqForm.lightSource === 'Other' && !reqForm.lightSourceOther.trim()) {
      alert('Please enter the Other Light Source.'); return
    }
    if (!requestModal) return
    setSaving(true)
    try {
      // the request number is given by the server
      const res = await labPost({
        action:    'create_request',
        indentId:  requestModal.id,
        unit:      requestModal.unit,
        party:     requestModal.party_name,
        quality:   requestModal.quality,
        ...reqForm,
      })
      if (!res.ok) { alert('Error: ' + res.error); return }
      showToast(`✓ Request ${res.id || ''} created`)
      setRequestModal(null)
      setReqForm({ ...BLANK_REQUEST })
      load()
    } finally { setSaving(false) }
  }

  // ── Issue actions ──────────────────────────────────────────────────────────

  const toggleIssue = async (issueId: string) => {
    await labPost({ action: 'toggle_issue', id: issueId, solved: !issues.find((i: any) => i.id === issueId)?.solved })
    const res = await labApi({ type: 'issues' })
    if (res.ok) setIssues(res.data || [])
  }

  const addIssue = async (requestId: string, desc: string, priority: string) => {
    // the issue number is given by the server
    const r = await labPost({ action: 'create_issue', requestId, description: desc, priority })
    if (!r.ok) { alert('Issue NOT raised: ' + (r.error || 'Unknown error')); return }
    const res = await labApi({ type: 'issues' })
    if (res.ok) setIssues(res.data || [])
    showToast(`✓ Issue ${r.id || ''} raised`)
  }

  // Only blank the page on the true first load; saveIndent/saveRequest/
  // closeIndent/toggleIssue/addIssue all call load() again afterward.
  if (loading && indents.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>
      Loading lab indents…
    </div>
  )

  // closed indents are hidden until "Show closed" is ticked
  const view = bar.apply(bar.done ? indents : indents.filter(i => !i.closed), [], {
    unit: i => i.unit || '', branch: i => i.branch || '', date: i => i.created_at || '',
    text: i => [i.id, i.unit, i.party_name, i.quality, i.request_given_by, i.branch, i.order_status, i.remarks,
      ...requests.filter(r => r.indent_id === i.id).flatMap(r => [r.id, r.shade_pantone])],
  })
  const indentExport = (rows: any[]) => rows.map(i => ({
    'Indent No': i.id, 'Date': fmtDateTime(i.created_at), 'Unit': i.unit || '', 'Party': i.party_name || '', 'Quality': i.quality || '',
    'LabDIP': i.num_lab_dip ?? '', 'Requested': reqCount(i.id), 'Pending': pendingCnt(i), 'Status': i.closed ? 'Closed' : 'Open',
    'Order Status': i.order_status || '', 'Given By': i.request_given_by || '', 'Branch': i.branch || '', 'Remarks': i.remarks || '',
  }))

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <ScopeTag />

      {/* Stats + New button */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap', alignItems: 'stretch' }}>
        <StatCard label="Total Indents"     value={stats.total}   color="var(--success)" />
        <StatCard label="Created Today"     value={stats.today}   color="var(--accent)" />
        <StatCard label="With Image"        value={stats.withImg} color="var(--warning)" />
        <StatCard label="Pending Requests"  value={stats.pending} color="var(--purple)" />
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center' }}>
          <button className="primary" onClick={() => { setEditingId(''); setForm({ ...BLANK_INDENT, unit: myScope?.units.length === 1 ? myScope.units[0] : '' }); setPersonText(''); setIndentModal(true) }}>
            + New Indent
          </button>
        </div>
      </div>

      {toast && (
        <div style={{ background: 'var(--success-light)', color: 'var(--success)',
          border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px',
          marginBottom: 10, fontSize: 13, fontWeight: 600 }}>
          {toast}
        </div>
      )}

      {/* Table */}
      <LabBar bar={bar} view={view} name="Lab Indent" doneLabel="Show closed" exportRows={indentExport}
        placeholder="Search indent, party, quality, person, request no, shade…" />
      <LabRefresh load={() => load(true)} />
      <div className="lab-table-wrap" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 10, overflow: 'auto' }}>
        {indents.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 60, color: 'var(--text-tertiary)' }}>
            <div style={{ fontSize: 32, marginBottom: 10 }}>📋</div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>No lab indents yet</div>
            <button className="primary" style={{ marginTop: 14 }}
              onClick={() => { setEditingId(''); setForm({ ...BLANK_INDENT, unit: myScope?.units.length === 1 ? myScope.units[0] : '' }); setPersonText(''); setIndentModal(true) }}>
              + Create First Indent
            </button>
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1100 }}>
            <thead style={{ background: 'var(--bg-secondary)' }}>
              <tr>
                {['Indent No','Date','Unit','Party','Quality','LabDIP','Requested','Pending','Status','Given By','Branch','Image','Remarks','Actions'].map(h => (
                  <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontSize: 10,
                    fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase',
                    letterSpacing: '0.05em', borderBottom: '1px solid var(--border-light)',
                    whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((indent, i) => {
                const requested = reqCount(indent.id)
                const pending   = pendingCnt(indent)
                return (
                  <tr key={indent.id} style={{
                    background: i % 2 === 0 ? 'var(--bg-primary)' : 'var(--bg-secondary)',
                    borderBottom: '1px solid var(--border-light)' }}>
                    <td style={{ ...td, fontWeight: 700, color: 'var(--accent)' }}>{indent.id}</td>
                    <td style={{ ...td, fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(indent.created_at)}</td>
                    <td style={td}>{indent.unit}</td>
                    <td style={{ ...td, fontWeight: 500 }}>{indent.party_name}</td>
                    <td style={td}>{indent.quality}</td>
                    <td style={{ ...td, textAlign: 'center', fontWeight: 700 }}>{indent.num_lab_dip}</td>
                    <td style={{ ...td, textAlign: 'center' }}>{requested}</td>
                    <td style={{ ...td, textAlign: 'center', fontWeight: 700,
                      color: pending > 0 ? 'var(--warning)' : 'var(--success)' }}>{pending}</td>
                    <td style={td}>
                      <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 9px', borderRadius: 4,
                        background: indent.closed ? 'var(--bg-secondary)' : 'var(--success-light)',
                        color: indent.closed ? 'var(--text-tertiary)' : 'var(--success)' }}>
                        {indent.closed ? 'Closed' : 'Open'}
                      </span>
                    </td>
                    <td style={td}>{indent.request_given_by || '-'}</td>
                    <td style={td}>{indent.branch}</td>
                    <td style={td}>{indent.request_image
                      ? <a href={imageUrl(indent.request_image)} target="_blank" rel="noreferrer" title="Open full image">
                          <img src={imageUrl(indent.request_image)} alt="" loading="lazy"
                            style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 4, border: '1px solid var(--border-light)', display: 'block' }} /></a>
                      : '-'}</td>
                    <td style={{ ...td, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>{indent.remarks || '-'}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      <button className="xs primary" disabled={indent.closed || pending === 0}
                        style={{ opacity: (indent.closed || pending === 0) ? 0.4 : 1 }}
                        onClick={() => setRequestModal(indent)}>
                        New Request
                      </button>
                      <button className="xs" style={{ marginLeft: 4 }}
                        onClick={() => {
                          setEditingId(indent.id)
                          setForm({
                            unit: indent.unit, partyName: indent.party_name, quality: indent.quality,
                            numberOfLabDip: String(indent.num_lab_dip), requestGivenBy: indent.request_given_by || '',
                            requestGivenById: indent.request_given_by_id
                              || members.find(m => m.name.toLowerCase() === String(indent.request_given_by || '').trim().toLowerCase())?.id || '',
                            orderStatus: indent.order_status, branch: indent.branch || '', remarks: indent.remarks || '',
                            requestImage: indent.request_image || '',
                          })
                          setPersonText(indent.request_given_by || '')
                          setIndentModal(true)
                        }}>
                        Edit
                      </button>
                      <button className="xs danger" style={{ marginLeft: 4, opacity: indent.closed ? 0.4 : 1 }}
                        disabled={indent.closed}
                        onClick={() => closeIndent(indent.id)}>
                        Close
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Indent modal */}
      {indentModal && (
        <div className="modal-overlay" onClick={() => setIndentModal(false)}>
          <div className="modal" style={{ maxWidth: 720 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">{editingId ? `Edit ${editingId}` : 'New Lab Indent'}</span>
              <button className="small" onClick={() => setIndentModal(false)}>✕</button>
            </div>
            {masterErr && <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 6, padding: '6px 10px', fontSize: 12, marginBottom: 10 }}>⚠ {masterErr}</div>}
            <div className="form-grid" style={{ marginBottom: 14 }}>
              <div className="form-group">
                <label>Unit *</label>
                <select value={form.unit} onChange={e => setForm(p => ({ ...p, unit: e.target.value }))}>
                  <option value="">Choose</option>
                  {units.filter(u => (u.is_active !== false || u.name === form.unit) && (!myScope?.units.length || myScope.units.some(x => x.toLowerCase() === String(u.name).toLowerCase()))).map(u => <option key={u.id} value={u.name}>{u.name}</option>)}
                  {form.unit && !units.some(u => u.name === form.unit) && <option value={form.unit}>{form.unit}</option>}
                </select>
              </div>
              <div className="form-group">
                <label>Party Name *</label>
                <SuggestInput value={form.partyName} placeholder="Type a party name…"
                  options={(myScope?.parties.length ? myScope.parties : customers).map(c => ({ key: c, label: c }))}
                  onChange={t => setForm(p => ({ ...p, partyName: t }))}
                  onPick={o => setForm(p => ({ ...p, partyName: o.label }))} />
                {form.partyName.trim() && (customers.some(c => partyKey(c) === partyKey(form.partyName))
                  ? <div style={{ fontSize: 11, color: '#065F46', marginTop: 3 }}>✓ In Customer Master</div>
                  : <div style={{ fontSize: 11, color: '#B45309', marginTop: 3 }}>⚠ New party — will be suggested to Customer Master</div>)}
              </div>
              <div className="form-group">
                <label>Quality *</label>
                <input value={form.quality} placeholder="Quality" onChange={e => setForm(p => ({ ...p, quality: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>No. of LabDIP *</label>
                <input type="number" min={1} value={form.numberOfLabDip} placeholder="No. of LabDIP"
                  onChange={e => setForm(p => ({ ...p, numberOfLabDip: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Order Status *</label>
                <select value={form.orderStatus} onChange={e => setForm(p => ({ ...p, orderStatus: e.target.value }))}>
                  <option value="">Choose</option>
                  {LAB_ORDER_STATUS.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Request Given By *</label>
                <SuggestInput value={personText} placeholder="Type a name…"
                  invalid={!!personText.trim() && !form.requestGivenById}
                  options={members.filter(m => m.is_active !== false && (!myScope?.branches.length || myScope.branches.some(b => b.toLowerCase() === String(m.branch_name).toLowerCase()))).map(m => ({
                    key: m.id, label: m.name, sub: [m.designation, m.branch_name].filter(Boolean).join(' · '),
                    search: [m.designation, m.branch_name, m.mobile].filter(Boolean).join(' '),
                  }))}
                  onChange={t => {
                    setPersonText(t)
                    const m = members.find(x => x.is_active !== false && x.name.toLowerCase() === t.trim().toLowerCase())
                    setForm(p => ({ ...p, requestGivenBy: m ? m.name : '', requestGivenById: m ? m.id : '', branch: m ? m.branch_name : '' }))
                  }}
                  onPick={o => {
                    const m = members.find(x => x.id === o.key)
                    if (!m) return
                    setPersonText(m.name)
                    setForm(p => ({ ...p, requestGivenBy: m.name, requestGivenById: m.id, branch: m.branch_name }))
                  }}
                  noMatch={<>No person found — <a href="/setup/branch-unit-master" target="_blank" rel="noreferrer">add in Branch &amp; Unit Master</a></>} />
                {personText.trim() && !form.requestGivenById && (
                  <div style={{ fontSize: 11, color: '#B45309', marginTop: 3 }}>Pick a person from the list</div>
                )}
              </div>
              <div className="form-group">
                <label>Branch</label>
                <input value={form.branch} disabled placeholder="Fills from the person" style={{ background: 'var(--bg-secondary)' }} />
              </div>
            </div>
            <div className="form-group" style={{ marginBottom: 14 }}>
              <label>Image <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>(optional — made smaller before upload)</span></label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {form.requestImage && (
                  <a href={imageUrl(form.requestImage)} target="_blank" rel="noreferrer">
                    <img src={imageUrl(form.requestImage)} alt="" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border-light)' }} />
                  </a>
                )}
                <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
                  onChange={async e => {
                    const f = e.target.files?.[0]; e.target.value = ''
                    if (!f) return
                    try {
                      setImgBusy('Making the image smaller…')
                      const blob = await compressImage(f)
                      setImgBusy(`Uploading ${fmtKB(blob.size)} (was ${fmtKB(f.size)})…`)
                      const fd = new FormData()
                      fd.append('file', blob, blob.type === 'image/webp' ? 'image.webp' : blob.type === 'image/png' ? 'image.png' : 'image.jpg')
                      const r = await fetch('/api/lab/image', { method: 'POST', body: fd }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
                      if (!r.ok) { alert('Image not uploaded: ' + (r.error || 'Unknown error')); return }
                      setForm(p => ({ ...p, requestImage: r.path }))
                      showToast(`✓ Image added (${fmtKB(blob.size)}, was ${fmtKB(f.size)})`)
                    } catch (err: any) { alert(err?.message || 'Image could not be read.') }
                    finally { setImgBusy('') }
                  }} />
                <button type="button" className="small" disabled={!!imgBusy} onClick={() => fileRef.current?.click()}>
                  {form.requestImage ? '🔁 Change image' : '📷 Add image'}
                </button>
                {form.requestImage && !imgBusy && (
                  <button type="button" className="small" onClick={() => setForm(p => ({ ...p, requestImage: '' }))}>Remove</button>
                )}
                {imgBusy && <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>{imgBusy}</span>}
              </div>
            </div>
            <div className="form-group" style={{ marginBottom: 14 }}>
              <label>Remarks</label>
              <textarea value={form.remarks} rows={2}
                onChange={e => setForm(p => ({ ...p, remarks: e.target.value }))} />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="primary" onClick={saveIndent} disabled={saving}>
                {saving ? 'Saving…' : editingId ? '✓ Update' : '✓ Save Indent'}
              </button>
              <button onClick={() => { setForm({ ...BLANK_INDENT }); setPersonText('') }}>Reset</button>
            </div>
          </div>
        </div>
      )}

      {/* Request modal */}
      {requestModal && (
        <div className="modal-overlay" onClick={() => setRequestModal(null)}>
          <div className="modal" style={{ maxWidth: 680 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">New Lab Request — {requestModal.id}</span>
              <button className="small" onClick={() => setRequestModal(null)}>✕</button>
            </div>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '10px 14px',
              marginBottom: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
              Request {reqCount(requestModal.id) + 1} of {requestModal.num_lab_dip} · 
              Pending after: {Math.max(0, pendingCnt(requestModal) - 1)}
            </div>
            <div className="form-grid" style={{ marginBottom: 14 }}>
              {[['Unit', requestModal.unit],['Party', requestModal.party_name],
                ['Quality', requestModal.quality],
                ['Branch', requestModal.branch],
              ].map(([l, v]) => (
                <div key={l} className="form-group">
                  <label>{l}</label>
                  <input value={v || ''} disabled style={{ background: 'var(--bg-secondary)' }} />
                </div>
              ))}
              <div className="form-group">
                <label>Yarn Design *</label>
                <input value={reqForm.yarnDesign} placeholder="Enter yarn design"
                  onChange={e => setReqForm(p => ({ ...p, yarnDesign: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Shade / Pantone *</label>
                <input value={reqForm.shadePantone} placeholder="Enter shade or pantone"
                  onChange={e => setReqForm(p => ({ ...p, shadePantone: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Fastness Type *</label>
                <select value={reqForm.fastnessType}
                  onChange={e => setReqForm(p => ({ ...p, fastnessType: e.target.value }))}>
                  <option value="">Choose</option>
                  {LAB_FASTNESS_TYPES.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Fastness Remark</label>
                <input value={reqForm.fastnessRemark} placeholder="Optional"
                  onChange={e => setReqForm(p => ({ ...p, fastnessRemark: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>Light Source *</label>
                <select value={reqForm.lightSource}
                  onChange={e => setReqForm(p => ({ ...p, lightSource: e.target.value, lightSourceOther: e.target.value === 'Other' ? p.lightSourceOther : '' }))}>
                  <option value="">Choose</option>
                  {LAB_LIGHT_SOURCE.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              {reqForm.lightSource === 'Other' && (
                <div className="form-group">
                  <label>Other Light Source *</label>
                  <input value={reqForm.lightSourceOther} placeholder="e.g. UV, A, F11"
                    onChange={e => setReqForm(p => ({ ...p, lightSourceOther: e.target.value }))} />
                </div>
              )}
            </div>
            <div className="form-group" style={{ marginBottom: 14 }}>
              <label>Other Remark</label>
              <textarea value={reqForm.otherRemark} rows={2}
                onChange={e => setReqForm(p => ({ ...p, otherRemark: e.target.value }))} />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="primary" onClick={saveRequest} disabled={saving}>
                {saving ? 'Saving…' : '✓ Save Request'}
              </button>
              <button onClick={() => setRequestModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Issues modal */}
      {issuesModal && (
        <IssuesModal
          requestId={issuesModal}
          onClose={() => setIssuesModal(null)}
          allIssues={issues}
          onToggle={toggleIssue}
          onAdd={(desc, pri) => addIssue(issuesModal, desc, pri)}
        />
      )}
    </div>
  )
}

const td: React.CSSProperties = { padding: '10px 12px', fontSize: 12, color: 'var(--text-primary)' }
