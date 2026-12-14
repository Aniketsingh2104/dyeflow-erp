'use client'
// Lab FMS — confirmed requests (both Sample Received + Parameters OK done on
// the Requested page), tracked in the same visual format as the Greige
// Register (colored section headers, each with Planned/Actual/Status/Delay).
//
// Planned-date rules (global day-offsets, editable at the top of this page —
// any user can edit for now; admin-only restriction is deferred to the
// future User Management module):
//   1. Greige RFS Fabric Received: Planned = FMS Date + fabric_received_days
//      — ONLY when Fabric Required = Yes; otherwise skipped entirely ("-").
//   2. Delivery Date Entry: Planned = (Fabric Required = Yes ? Fabric
//      Received's Actual : FMS Date) + delivery_date_days. Auto-marks Done
//      (and Actual generates) only once BOTH Chart No AND Delivery Date are
//      filled in.
//   3. 1st Submission: Planned = Delivery Date value written + first_submission_days.
//   4. Lab Approval: Planned = 1st Submission's Actual + lab_approval_days.

import { useEffect, useState, useCallback, useRef } from 'react'
import { labApi, labPost, StatCard, fmtDateTime } from '../_shared'
import { getActiveUserRecord, isAdminUser } from '@/lib/permissions'
import SheetCell, { ymdToDmy } from '@/components/SheetCell'

function delay(planned: Date | null, actualIso: string | undefined | null, now: number): string {
  if (!planned) return '-'
  const base = actualIso ? new Date(actualIso).getTime() : now
  const diff = base - planned.getTime()
  if (diff <= 0) {
    if (actualIso) return 'On time'
    const remain = -diff
    const h = Math.floor(remain / 3600000)
    const m = Math.floor((remain % 3600000) / 60000)
    return `${h}h ${m}m left`
  }
  const h = Math.floor(diff / 3600000)
  const m = Math.floor((diff % 3600000) / 60000)
  return `${h}h ${m}m late`
}

export default function LabFmsPage() {
  const [requests, setRequests] = useState<any[]>([])
  const [indents,  setIndents]  = useState<any[]>([])
  const [supervisors, setSupervisors] = useState<any[]>([])
  const [settings, setSettings] = useState<Record<string, string>>({
    delivery_date_days: '1', fabric_received_days: '1', first_submission_days: '1', lab_approval_days: '1',
    requested_overdue_days: '2', issue_reply_overdue_days: '1',
  })
  const [loading,  setLoading]  = useState(true)
  const [toast,    setToast]    = useState('')
  const [saving,   setSaving]   = useState(false)
  const [now, setNow] = useState(() => Date.now())

  // Inline editing (Chart Number, Delivery Date) — same click-to-edit pattern
  // as Greige Register's LOT NO. column.
  const [editingField, setEditingField] = useState<string | null>(null) // `${id}::${field}`
  const [editValue,    setEditValue]    = useState('')

  // Planned-date rules: changed only by an admin, in the ⚙ Settings popup
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => { setIsAdmin(isAdminUser(getActiveUserRecord())) }, [])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsDraft, setSettingsDraft] = useState<Record<string, string>>({})
  // Details modal for the secondary lab values (L/A/B/DE, Remark).
  const [detailsModal, setDetailsModal] = useState<any>(null)
  const [detailsForm,  setDetailsForm]  = useState<any>({})

  // Lab Number(s) modal — opens when ticking the 1st Submission checkbox.
  // Same proven pattern as Greige Register's lot-entry form: separate boxes
  // per row, "+ Add Another", no compound syntax to type.
  const [labNumberModal, setLabNumberModal] = useState<any>(null)
  const [labNumberRows, setLabNumberRows] = useState<string[]>([''])

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  // Ticks every minute so live countdowns stay accurate.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [reqRes, indRes, setRes, supRes] = await Promise.all([
        labApi({ type: 'requests' }),
        labApi({ type: 'indents' }),
        labApi({ type: 'settings' }),
        fetch('/api/supervisors', { cache: 'no-store' }).then(r => r.json()),
      ])
      if (reqRes.ok) setRequests((reqRes.data || []).filter((r: any) => r.confirmed))
      if (indRes.ok) setIndents(indRes.data || [])
      if (setRes.ok) setSettings((prev) => ({ ...prev, ...setRes.data }))
      if (supRes.ok) setSupervisors(supRes.data || [])
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const indentById = (id: string) => indents.find(ind => ind.id === id)

  const patchFmsData = async (r: any, extra: Record<string, any>) => {
    // only the changed fields are sent — another user's entry on the same request is never overwritten
    return labPost({ action: 'merge_fms', id: r.id, fmsPatch: extra })
  }

  // Excel-like cells (Chart No, Delivery Date): only the changed field is sent;
  // saves of one row run one after another; the row updates in place (no reload).
  const rowChain = useRef<Record<string, Promise<any>>>({})
  const saveCell = (r: any, field: 'chartNumber' | 'deliveryDate', value: string): Promise<boolean> => {
    const fmsPatch: Record<string, any> = { [field]: value || null }
    if (field === 'deliveryDate') fmsPatch.deliveryDateEnteredAt = value ? new Date().toISOString() : null
    const run = async () => {
      const res = await labPost({ action: 'merge_fms', id: r.id, fmsPatch })
      if (!res.ok) { showToast(`⚠ ${r.id} ${field === 'chartNumber' ? 'Chart No' : 'Delivery Date'} NOT saved: ${res.error || 'Unknown error'} — the cell is red, type it again`); return false }
      setRequests(prev => prev.map(x => x.id === r.id ? { ...x, fms_data: res.fms_data } : x))
      return true
    }
    const p = (rowChain.current[r.id] || Promise.resolve()).then(run, run)
    rowChain.current[r.id] = p
    return p
  }

  const startEdit = (id: string, field: string, currentValue: string) => {
    setEditingField(`${id}::${field}`)
    setEditValue(currentValue || '')
  }

  const saveField = async (r: any, field: string) => {
    setSaving(true)
    try {
      const extra: Record<string, any> = { [field]: editValue }
      if (field === 'deliveryDate') extra.deliveryDateEnteredAt = new Date().toISOString()
      const res = await patchFmsData(r, extra)
      if (!res.ok) { alert('Error: ' + res.error); return }
      setEditingField(null)
      load()
    } finally { setSaving(false) }
  }

  const setFabricRequired = async (r: any, value: string) => {
    setSaving(true)
    try {
      const res = await patchFmsData(r, { fabricRequired: value })
      if (!res.ok) { alert('Error: ' + res.error); return }
      load()
    } finally { setSaving(false) }
  }

  const setFabricSupervisor = async (r: any, value: string) => {
    setSaving(true)
    try {
      const res = await patchFmsData(r, { fabricRequiredSupervisor: value })
      if (!res.ok) { alert('Error: ' + res.error); return }
      load()
    } finally { setSaving(false) }
  }

  const markFabricReceived = async (r: any) => {
    setSaving(true)
    try {
      const res = await patchFmsData(r, { fabricReceivedAt: new Date().toISOString() })
      if (!res.ok) { alert('Error: ' + res.error); return }
      showToast('✓ Greige RFS Fabric Received marked')
      load()
    } finally { setSaving(false) }
  }

  const markLabApproval = async (r: any) => {
    setSaving(true)
    try {
      const res = await patchFmsData(r, { labApprovalAt: new Date().toISOString() })
      if (!res.ok) { alert('Error: ' + res.error); return }
      showToast('✓ Lab Approval marked')
      load()
    } finally { setSaving(false) }
  }

  // 1st Submission — checkbox toggle. Ticking opens the Lab Number modal
  // (required before it actually saves as submitted); unticking clears the
  // flag directly, no confirmation — keeps it easy to correct a mis-click.
  // Lab Numbers already entered stay stored so re-ticking can reuse them.
  const openLabNumberModal = (r: any) => {
    const existing = r.fms_data?.labNumbers || []
    setLabNumberRows(existing.length > 0 ? existing : [''])
    setLabNumberModal(r)
  }
  const addLabNumberRow = () => setLabNumberRows(prev => [...prev, ''])
  const removeLabNumberRow = (idx: number) => setLabNumberRows(prev => prev.filter((_, i) => i !== idx))
  const updateLabNumberRow = (idx: number, value: string) => setLabNumberRows(prev => prev.map((v, i) => i === idx ? value : v))

  const saveLabNumbers = async () => {
    if (!labNumberModal) return
    const cleaned = labNumberRows.map(v => v.trim()).filter(Boolean)
    if (cleaned.length === 0) { alert('Enter at least one Lab Number.'); return }
    setSaving(true)
    try {
      const res = await patchFmsData(labNumberModal, { labNumbers: cleaned, firstSubmissionAt: new Date().toISOString() })
      if (!res.ok) { alert('Error: ' + res.error); return }
      showToast('✓ 1st Submission marked')
      setLabNumberModal(null)
      load()
    } finally { setSaving(false) }
  }

  const unmarkFirstSubmission = async (r: any) => {
    setSaving(true)
    try {
      const res = await patchFmsData(r, { firstSubmissionAt: null })
      if (!res.ok) { alert('Error: ' + res.error); return }
      load()
    } finally { setSaving(false) }
  }

  const toggleFirstSubmission = (r: any, checked: boolean) => {
    if (checked) openLabNumberModal(r)
    else unmarkFirstSubmission(r)
  }

  // Lab Approval — simple checkbox toggle, no extra data needed.
  const toggleLabApproval = async (r: any, checked: boolean) => {
    setSaving(true)
    try {
      const res = await patchFmsData(r, { labApprovalAt: checked ? new Date().toISOString() : null })
      if (!res.ok) { alert('Error: ' + res.error); return }
      load()
    } finally { setSaving(false) }
  }

  const saveDetails = async () => {
    if (!detailsModal) return
    setSaving(true)
    try {
      const res = await patchFmsData(detailsModal, { lValue: detailsForm.lValue ?? '', aValue: detailsForm.aValue ?? '', bValue: detailsForm.bValue ?? '', deValue: detailsForm.deValue ?? '', remark: detailsForm.remark ?? '' })
      if (!res.ok) { alert('Error: ' + res.error); return }
      showToast('✓ Lab values saved')
      setDetailsModal(null)
      load()
    } finally { setSaving(false) }
  }

  const saveSettings = async () => {
    const keys = ['fabric_received_days', 'delivery_date_days', 'first_submission_days', 'lab_approval_days', 'requested_overdue_days', 'issue_reply_overdue_days']
    for (const k of keys) {
      const v = String(Math.max(0, parseInt(settingsDraft[k]) || 0))
      if (v === String(settings[k])) continue
      const r = await labPost({ action: 'update_setting', key: k, value: v })
      if (!r.ok) { alert('Settings NOT saved: ' + (r.error || 'Unknown error')); return }
    }
    setSettings(p => ({ ...p, ...Object.fromEntries(keys.map(k => [k, String(Math.max(0, parseInt(settingsDraft[k]) || 0))])) }))
    setSettingsOpen(false)
    showToast('✓ Planned-date rules saved')
  }

  // Delete from Lab FMS → back to the Lab Requested page (ticks + FMS progress cleared)
  const returnToRequested = async (r: any) => {
    const fd = r.fms_data || {}
    const done = [fd.fabricReceivedAt && 'Fabric Received', fd.deliveryDate && 'Delivery Date', fd.firstSubmissionAt && '1st Submission', fd.labApprovalAt && 'Lab Approval'].filter(Boolean)
    if (!confirm(`Remove ${r.id} from Lab FMS?\n\nIt goes back to Lab Requested — Sample Received and Parameters OK are cleared and have to be done again.` +
      (done.length ? `\n\n⚠ Its FMS progress is cleared too: ${done.join(', ')}.` : ''))) return
    setSaving(true)
    try {
      const res = await labPost({ action: 'return_to_requested', id: r.id })
      if (!res.ok) { alert('Error: ' + res.error); if (res.stale) load(); return }
      setRequests(prev => prev.filter(x => x.id !== r.id))
      showToast(`✓ ${r.id} is back on Lab Requested`)
    } finally { setSaving(false) }
  }

  // ── Planned-date calculations ──────────────────────────────────────────

  const fmsDate = (r: any) => r.confirmed_at || r.created_at

  // 1. Greige RFS Fabric Received — only when Fabric Required = Yes.
  const fabricPlanned = (r: any): Date | null => {
    const fd = r.fms_data || {}
    if (fd.fabricRequired !== 'Yes') return null
    const anchor = fmsDate(r)
    if (!anchor) return null
    const days = parseInt(settings.fabric_received_days) || 0
    const d = new Date(anchor)
    d.setDate(d.getDate() + days)
    return d
  }

  // 2. Delivery Date Entry — anchor depends on whether Fabric was required.
  const deliveryPlanned = (r: any): Date | null => {
    const fd = r.fms_data || {}
    const days = parseInt(settings.delivery_date_days) || 0
    const anchor = fd.fabricRequired === 'Yes' ? fd.fabricReceivedAt : fmsDate(r)
    if (!anchor) return null
    const d = new Date(anchor)
    d.setDate(d.getDate() + days)
    return d
  }

  // 3. 1st Submission — from the Delivery Date value written (not a timestamp).
  const submissionPlanned = (r: any): Date | null => {
    const fd = r.fms_data || {}
    if (!fd.deliveryDate) return null
    const days = parseInt(settings.first_submission_days) || 0
    const d = new Date(fd.deliveryDate)
    d.setDate(d.getDate() + days)
    return d
  }

  // 4. Lab Approval — from 1st Submission's Actual timestamp.
  const approvalPlanned = (r: any): Date | null => {
    const fd = r.fms_data || {}
    if (!fd.firstSubmissionAt) return null
    const days = parseInt(settings.lab_approval_days) || 0
    const d = new Date(fd.firstSubmissionAt)
    d.setDate(d.getDate() + days)
    return d
  }

  // Only blank the page on the true first load; actions here call load()
  // again afterward, which would otherwise wipe the whole page every time.
  if (loading && requests.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>Loading…</div>
  )

  const hd = (bg?: string, color?: string): React.CSSProperties => ({
    padding: '7px 8px', textAlign: 'left', fontSize: 9, fontWeight: 700,
    textTransform: 'uppercase', letterSpacing: '0.04em',
    borderBottom: '1px solid var(--border-light)', whiteSpace: 'nowrap',
    background: bg || 'var(--bg-secondary)', color: color || 'var(--text-tertiary)',
  })

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <StatCard label="In Lab FMS"          value={requests.length}                                            color="var(--accent)" />
        <StatCard label="Fabric Received"     value={requests.filter(r=>r.fms_data?.fabricReceivedAt).length}    color="var(--success)" />
        <StatCard label="Delivery Date Entered" value={requests.filter(r=>r.fms_data?.deliveryDate).length}      color="var(--warning)" />
        <StatCard label="1st Submission Done" value={requests.filter(r=>r.fms_data?.firstSubmissionAt).length}   color="var(--purple)" />
        <StatCard label="Lab Approval Done"   value={requests.filter(r=>r.fms_data?.labApprovalAt).length}        color="#8E24AA" />
      </div>

      {/* Planned-date rules — shown as text; only an admin changes them (⚙ Settings) */}
      <div style={{ display: 'flex', gap: 14, marginBottom: 16, alignItems: 'center', fontSize: 11, flexWrap: 'wrap', color: 'var(--text-tertiary)' }}>
        <span style={{ fontWeight: 700, textTransform: 'uppercase', fontSize: 10 }}>Planned-date rules:</span>
        <span>Fabric Received = FMS Date + {settings.fabric_received_days}d</span>
        <span>Delivery Date = Fabric Actual / FMS Date + {settings.delivery_date_days}d</span>
        <span>1st Submission = Delivery Date + {settings.first_submission_days}d</span>
        <span>Lab Approval = Submission Actual + {settings.lab_approval_days}d</span>
        {isAdmin && <button className="small" style={{ marginLeft: 'auto' }} onClick={() => { setSettingsDraft({ ...settings }); setSettingsOpen(true) }}>⚙ Settings</button>}
      </div>

      {settingsOpen && (
        <div className="modal-overlay" onClick={() => setSettingsOpen(false)}>
          <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><span className="modal-title">⚙ Lab FMS — Planned-date rules</span><button className="small" onClick={() => setSettingsOpen(false)}>✕</button></div>
            {([
              ['fabric_received_days', '1. Fabric Received', 'FMS Date +'],
              ['delivery_date_days', '2. Delivery Date', '(Fabric Actual or FMS Date) +'],
              ['first_submission_days', '3. 1st Submission', 'Delivery Date +'],
              ['lab_approval_days', '4. Lab Approval', 'Submission Actual +'],
              ['requested_overdue_days', 'PC: Check-in overdue', 'request made +'],
              ['issue_reply_overdue_days', 'PC: Issue overdue', 'last message +'],
            ] as [string, string, string][]).map(([k, label, rule]) => (
              <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 13 }}>
                <span style={{ fontWeight: 700, minWidth: 140 }}>{label}</span>
                <span style={{ color: 'var(--text-secondary)', flex: 1 }}>= {rule}</span>
                <input type="number" min="0" value={settingsDraft[k] ?? ''} onChange={e => setSettingsDraft(p => ({ ...p, [k]: e.target.value }))}
                  style={{ width: 64, textAlign: 'center' }} />
                <span>day(s)</span>
              </div>
            ))}
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 12 }}>Only an admin can change these. They apply to every request in Lab FMS.</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setSettingsOpen(false)}>Cancel</button>
              <button className="primary" onClick={saveSettings}>✓ Save</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div style={{ background: toast.startsWith('⚠') ? '#FEE2E2' : 'var(--success-light)', color: toast.startsWith('⚠') ? '#991B1B' : 'var(--success)',
          border: `1px solid ${toast.startsWith('⚠') ? '#FCA5A5' : 'var(--success)'}`, borderRadius: 8, padding: '8px 14px',
          marginBottom: 10, fontSize: 13, fontWeight: 600 }}>{toast}</div>
      )}

      <div className="lab-table-wrap" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 10, overflow: 'auto' }}>
        {requests.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-tertiary)', fontSize: 14 }}>
            No confirmed requests in Lab FMS. Both Sample Received and Parameters OK must be marked on the Requested page first.
          </div>
        ) : (
          <table style={{ borderCollapse: 'collapse', minWidth: 1700, width: '100%', fontSize: 11 }}>
            <thead>
              <tr>
                <th rowSpan={2} style={hd()}>Request No</th>
                <th rowSpan={2} style={hd()}>Indent No</th>
                <th rowSpan={2} style={hd()}>Date</th>
                <th rowSpan={2} style={hd()}>Unit</th>
                <th rowSpan={2} style={hd()}>Party</th>
                <th rowSpan={2} style={hd()}>Quality</th>
                <th rowSpan={2} style={hd()}>Request Given By</th>
                <th rowSpan={2} style={hd()}>Order Status</th>
                <th rowSpan={2} style={hd()}>Branch</th>
                <th rowSpan={2} style={hd()}>Light Source</th>
                <th rowSpan={2} style={hd()}>Yarn Design</th>
                <th rowSpan={2} style={hd()}>Shade/Pantone</th>
                <th rowSpan={2} style={hd()}>Fastness</th>
                <th rowSpan={2} style={hd()}>Fastness Remark</th>
                <th rowSpan={2} style={hd()}>Other Remark</th>
                <th rowSpan={2} style={hd()}>Chart No</th>
                <th rowSpan={2} style={hd()}>Delivery Date</th>
                <th rowSpan={2} style={hd()}>Fabric Required</th>
                <th colSpan={4} style={hd('#BBDEFB', '#0C447C')}>Greige RFS Fabric Received</th>
                <th colSpan={4} style={hd('#C8E6C9', '#1B5E20')}>Delivery Date Entry</th>
                <th colSpan={4} style={hd('#FFE0B2', '#E65100')}>1st Submission</th>
                <th colSpan={4} style={hd('#E1BEE7', '#6A1B9A')}>Lab Approval</th>
                <th rowSpan={2} style={hd()}>Details</th>
              </tr>
              <tr>
                {['Planned','Actual','Status','Delay'].map(h => <th key={'f'+h} style={hd('#BBDEFB', '#0C447C')}>{h}</th>)}
                {['Planned','Actual','Status','Delay'].map(h => <th key={'d'+h} style={hd('#C8E6C9', '#1B5E20')}>{h}</th>)}
                {['Planned','Actual','Status','Delay'].map(h => <th key={'s'+h} style={hd('#FFE0B2', '#E65100')}>{h}</th>)}
                {['Planned','Actual','Status','Delay'].map(h => <th key={'a'+h} style={hd('#E1BEE7', '#6A1B9A')}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {requests.map((r, i) => {
                const fd = r.fms_data || {}
                const fPlanned = fabricPlanned(r)
                const dPlanned = deliveryPlanned(r)
                const sPlanned = submissionPlanned(r)
                const aPlanned = approvalPlanned(r)
                const deliveryDone = !!(fd.chartNumber && fd.deliveryDate)
                return (
                <tr key={r.id} style={{
                  background: i % 2 === 0 ? 'var(--bg-primary)' : 'var(--bg-secondary)',
                  borderBottom: '1px solid var(--border-light)' }}>
                  <td style={{ ...td, fontWeight: 700, color: 'var(--accent)' }}>{r.id}</td>
                  <td style={td}>{r.indent_id || '-'}</td>
                  <td style={{ ...td, fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.confirmed_at || r.created_at)}</td>
                  <td style={td}>{r.unit || '-'}</td>
                  <td style={{ ...td, fontWeight: 500 }}>{r.party || '-'}</td>
                  <td style={td}>{r.quality || '-'}</td>
                  <td style={td}>{indentById(r.indent_id)?.request_given_by || '-'}</td>
                  <td style={td}>{indentById(r.indent_id)?.order_status || '-'}</td>
                  <td style={td}>{indentById(r.indent_id)?.branch || '-'}</td>
                  <td style={td}>{r.light_source === 'Other' ? (r.light_source_other || 'Other') : (r.light_source || '-')}</td>
                  <td style={td}>{r.yarn_design || '-'}</td>
                  <td style={td}>{r.shade_pantone || '-'}</td>
                  <td style={td}>{r.fastness_type || '-'}</td>
                  <td style={{ ...td, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.fastness_remark || '-'}</td>
                  <td style={{ ...td, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.other_remark || '-'}</td>

                  {/* Chart No / Delivery Date — Excel-like cells: type, Enter → next row */}
                  <td style={{ ...td, padding: '4px 6px' }}>
                    <SheetCell column="chartNumber" value={fd.chartNumber} placeholder="Chart no" width={100}
                      onSave={v => saveCell(r, 'chartNumber', v)} />
                  </td>
                  <td style={{ ...td, padding: '4px 6px' }}>
                    <SheetCell column="deliveryDate" kind="date" value={fd.deliveryDate} placeholder="dd/mm/yyyy" width={100}
                      onSave={v => saveCell(r, 'deliveryDate', v)} />
                  </td>

                  {/* Fabric Required — Yes/No, then Supervisor dropdown if Yes */}
                  <td style={{ ...td, whiteSpace: 'normal', minWidth: 150 }}>
                    <select value={fd.fabricRequired || ''} disabled={saving}
                      onChange={e => setFabricRequired(r, e.target.value)}
                      style={{ fontSize: 11, padding: '3px 6px', border: '1px solid var(--border-medium)', borderRadius: 4 }}>
                      <option value="">Choose</option>
                      <option value="Yes">Yes</option>
                      <option value="No">No</option>
                    </select>
                    {fd.fabricRequired === 'Yes' && (
                      <select value={fd.fabricRequiredSupervisor || ''} disabled={saving}
                        onChange={e => setFabricSupervisor(r, e.target.value)}
                        style={{ fontSize: 11, padding: '3px 6px', marginTop: 4, display: 'block',
                          border: '1px solid var(--border-medium)', borderRadius: 4 }}>
                        <option value="">Select Supervisor</option>
                        {supervisors.map((s: any) => <option key={s.id} value={s.name}>{s.name}</option>)}
                      </select>
                    )}
                  </td>

                  {/* 1. Greige RFS Fabric Received */}
                  <td style={{ ...td, background: '#BBDEFB' }}>{fPlanned ? fmtDateTime(fPlanned.toISOString()) : '-'}</td>
                  <td style={{ ...td, background: '#BBDEFB', fontWeight: 700, color: '#1B5E20' }}>
                    {fd.fabricReceivedAt ? fmtDateTime(fd.fabricReceivedAt) : (
                      fd.fabricRequired === 'Yes'
                        ? <button className="xs primary" disabled={saving} onClick={() => markFabricReceived(r)}>Received ✓</button>
                        : <span style={{ color: 'var(--text-tertiary)' }}>-</span>
                    )}
                  </td>
                  <td style={{ ...td, background: '#BBDEFB', textAlign: 'center' }}>{fd.fabricReceivedAt ? '✓' : '-'}</td>
                  <td style={{ ...td, background: '#BBDEFB',
                    color: !fd.fabricReceivedAt && fPlanned && now > fPlanned.getTime() ? 'var(--danger)' : 'inherit' }}>
                    {delay(fPlanned, fd.fabricReceivedAt, now)}
                  </td>

                  {/* 2. Delivery Date Entry — Done only once BOTH Chart No + Delivery Date are set */}
                  <td style={{ ...td, background: '#C8E6C9' }}>{dPlanned ? fmtDateTime(dPlanned.toISOString()) : '-'}</td>
                  <td style={{ ...td, background: '#C8E6C9', fontWeight: 700, color: '#1B5E20' }}>{fd.deliveryDate ? ymdToDmy(fd.deliveryDate) : '-'}</td>
                  <td style={{ ...td, background: '#C8E6C9', textAlign: 'center' }}>{deliveryDone ? '✓' : '-'}</td>
                  <td style={{ ...td, background: '#C8E6C9',
                    color: !deliveryDone && dPlanned && now > dPlanned.getTime() ? 'var(--danger)' : 'inherit' }}>
                    {delay(dPlanned, deliveryDone ? fd.deliveryDateEnteredAt : null, now)}
                  </td>

                  {/* 3. 1st Submission — checkbox lives in Status; ticking opens the Lab Number modal */}
                  <td style={{ ...td, background: '#FFE0B2' }}>{sPlanned ? fmtDateTime(sPlanned.toISOString()) : '-'}</td>
                  <td style={{ ...td, background: '#FFE0B2', fontWeight: 700, color: '#E65100' }}>
                    <span title={fd.firstSubmissionBy ? `by ${fd.firstSubmissionBy}` : undefined}>{fd.firstSubmissionAt ? fmtDateTime(fd.firstSubmissionAt) : '-'}</span>
                  </td>
                  <td style={{ ...td, background: '#FFE0B2', textAlign: 'center' }}>
                    <input type="checkbox" checked={!!fd.firstSubmissionAt} disabled={saving}
                      onChange={e => toggleFirstSubmission(r, e.target.checked)} />
                  </td>
                  <td style={{ ...td, background: '#FFE0B2',
                    color: !fd.firstSubmissionAt && sPlanned && now > sPlanned.getTime() ? 'var(--danger)' : 'inherit' }}>
                    {delay(sPlanned, fd.firstSubmissionAt, now)}
                  </td>

                  {/* 4. Lab Approval — checkbox lives in Status */}
                  <td style={{ ...td, background: '#E1BEE7' }}>{aPlanned ? fmtDateTime(aPlanned.toISOString()) : '-'}</td>
                  <td style={{ ...td, background: '#E1BEE7', fontWeight: 700, color: '#6A1B9A' }}>
                    <span title={fd.labApprovalBy ? `by ${fd.labApprovalBy}` : undefined}>{fd.labApprovalAt ? fmtDateTime(fd.labApprovalAt) : '-'}</span>
                  </td>
                  <td style={{ ...td, background: '#E1BEE7', textAlign: 'center' }}>
                    <input type="checkbox" checked={!!fd.labApprovalAt} disabled={saving}
                      onChange={e => toggleLabApproval(r, e.target.checked)} />
                  </td>
                  <td style={{ ...td, background: '#E1BEE7',
                    color: !fd.labApprovalAt && aPlanned && now > aPlanned.getTime() ? 'var(--danger)' : 'inherit' }}>
                    {delay(aPlanned, fd.labApprovalAt, now)}
                  </td>

                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button className="xs" onClick={() => { setDetailsModal(r); setDetailsForm(fd) }}>L/A/B/DE</button>
                    <button className="xs danger" style={{ marginLeft: 4 }} disabled={saving} title="Send back to Lab Requested"
                      onClick={() => returnToRequested(r)}>Delete</button>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {detailsModal && (
        <div className="modal-overlay" onClick={() => setDetailsModal(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Lab Values — {detailsModal.id}</span>
              <button className="small" onClick={() => setDetailsModal(null)}>✕</button>
            </div>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 8,
              padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>
              {detailsModal.party} · {detailsModal.shade_pantone}
            </div>
            <div className="form-grid" style={{ marginBottom: 14 }}>
              <div className="form-group">
                <label>L Value</label>
                <input value={detailsForm.lValue || ''} placeholder="L*"
                  onChange={e => setDetailsForm((p: any) => ({ ...p, lValue: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>A Value</label>
                <input value={detailsForm.aValue || ''} placeholder="a*"
                  onChange={e => setDetailsForm((p: any) => ({ ...p, aValue: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>B Value</label>
                <input value={detailsForm.bValue || ''} placeholder="b*"
                  onChange={e => setDetailsForm((p: any) => ({ ...p, bValue: e.target.value }))} />
              </div>
              <div className="form-group">
                <label>DE Value</label>
                <input value={detailsForm.deValue || ''} placeholder="ΔE"
                  onChange={e => setDetailsForm((p: any) => ({ ...p, deValue: e.target.value }))} />
              </div>
            </div>
            <div className="form-group" style={{ marginBottom: 14 }}>
              <label>Remark</label>
              <textarea value={detailsForm.remark || ''} rows={2}
                onChange={e => setDetailsForm((p: any) => ({ ...p, remark: e.target.value }))} />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="primary" onClick={saveDetails} disabled={saving}>
                {saving ? 'Saving…' : '✓ Save'}
              </button>
              <button onClick={() => setDetailsModal(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Lab Number(s) — opens on ticking 1st Submission, no compound syntax to type */}
      {labNumberModal && (
        <div className="modal-overlay" onClick={() => setLabNumberModal(null)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Lab Number(s) — {labNumberModal.id}</span>
              <button className="small" onClick={() => setLabNumberModal(null)}>✕</button>
            </div>
            <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '10px 14px',
              marginBottom: 14, fontSize: 13 }}>
              {labNumberModal.party} · {labNumberModal.shade_pantone}
            </div>
            {labNumberRows.map((val, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
                <input value={val} placeholder="e.g. LN-001" autoFocus={idx === labNumberRows.length - 1} data-labnum={idx}
                  onChange={e => updateLabNumberRow(idx, e.target.value)}
                  onKeyDown={e => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    const focusRow = (i: number) => setTimeout(() => document.querySelector<HTMLInputElement>(`input[data-labnum="${i}"]`)?.focus(), 0)
                    if (idx < labNumberRows.length - 1) { focusRow(idx + 1); return }
                    // Enter on the last row: typed → a new row below · empty → save
                    if (val.trim()) { addLabNumberRow(); focusRow(idx + 1) }
                    else if (labNumberRows.some(v => v.trim())) saveLabNumbers()
                  }}
                  style={{ flex: 1, padding: '7px 10px', fontSize: 13,
                    border: '1px solid var(--border-medium)', borderRadius: 6 }} />
                <button className="xs" onClick={() => removeLabNumberRow(idx)}
                  disabled={labNumberRows.length === 1}
                  style={{ opacity: labNumberRows.length === 1 ? 0.3 : 1 }}>✕</button>
              </div>
            ))}
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', margin: '-2px 0 8px' }}>Enter = next / new row · Enter on an empty last row = Save</div>
            <button className="small" onClick={addLabNumberRow} style={{ marginBottom: 14 }}>
              + Add Another Lab Number
            </button>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setLabNumberModal(null)}>Cancel</button>
              <button className="primary" onClick={saveLabNumbers} disabled={saving}>
                {saving ? 'Saving…' : '✓ Save & Mark Submitted'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const td: React.CSSProperties = { padding: '6px 8px', fontSize: 11, color: 'var(--text-primary)', whiteSpace: 'nowrap' }
