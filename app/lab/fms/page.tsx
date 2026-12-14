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
import { labApi, labPost, StatCard, fmtDateTime, LabRefresh } from '../_shared'
import { RequestLink, IndentLink } from '../_panel'
import LabBar, { useLabBar } from '@/components/LabBar'
import { getActiveUserRecord, isAdminUser } from '@/lib/permissions'
import SheetCell, { ymdToDmy } from '@/components/SheetCell'
import { plannedDates, workDaysFrom, type WorkDays } from '@/lib/labPlan'
import { labNoKey } from '@/lib/labNo'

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
    dispatch_days: '1', dispatch_receive_days: '3', party_dispatch_days: '1', liquor_ratio: '8',
  })
  const [loading,  setLoading]  = useState(true)
  const [toast,    setToast]    = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [workDays, setWorkDays] = useState<WorkDays>(null)   // holidays + Sundays skipped in planned dates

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
  // every Lab Number already used (duplicate check) · popup message · saving
  const [labNoIndex, setLabNoIndex] = useState<any[] | null>(null)
  const [labNoMsg, setLabNoMsg] = useState('')
  const [labNoSaving, setLabNoSaving] = useState(false)

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  // Ticks every minute so live countdowns stay accurate.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])

  // saves still on their way — a refresh must not put older data over them
  const pendingSaves = useRef(0)
  const bar = useLabBar('fms')
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [reqRes, indRes, setRes, supRes] = await Promise.all([
        labApi({ type: 'requests', view: 'fms', ...bar.serverParams() }),
        labApi({ type: 'indents' }),
        labApi({ type: 'settings' }),
        fetch('/api/supervisors', { cache: 'no-store' }).then(r => r.json()),
      ])
      if (silent === true && pendingSaves.current > 0) return
      if (reqRes.ok) setRequests(reqRes.data || [])
      if (indRes.ok) setIndents(indRes.data || [])
      if (setRes.ok) { setSettings((prev) => ({ ...prev, ...setRes.data })); setWorkDays(workDaysFrom(setRes.workdays)) }
      if (supRes.ok) setSupervisors(supRes.data || [])
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load, bar.serverKey])   // also when "Show completed" / its dates change

  const indentById = (id: string) => indents.find(ind => ind.id === id)

  // Every change on this page: the row changes on screen at once, only the
  // changed fields are sent, and the save runs in the background — no page
  // reload, other rows stay usable. Saves of one row run one after another.
  // A failed save puts the old values back and shows a red message.
  const rowChain = useRef<Record<string, Promise<any>>>({})
  const patchRow = (r: any, extra: Record<string, any>, okMsg?: string): Promise<boolean> => {
    const before: Record<string, any> = {}
    Object.keys(extra).forEach(k => { before[k] = r.fms_data?.[k] ?? null })
    setRequests(prev => prev.map(x => x.id === r.id ? { ...x, fms_data: { ...(x.fms_data || {}), ...extra } } : x))
    pendingSaves.current++
    const run = async () => {
      let err = ''
      try {
        const res = await labPost({ action: 'merge_fms', id: r.id, fmsPatch: extra })
        if (res.ok) setRequests(prev => prev.map(x => x.id === r.id ? { ...x, fms_data: res.fms_data } : x))
        else err = res.error || 'Unknown error'
      } catch { err = 'network error' }
      finally { pendingSaves.current-- }
      if (err) {
        setRequests(prev => prev.map(x => x.id === r.id ? { ...x, fms_data: { ...(x.fms_data || {}), ...before } } : x))
        showToast(`⚠ ${r.id} NOT saved: ${err}`)
        return false
      }
      if (okMsg) showToast(okMsg)
      return true
    }
    const p = (rowChain.current[r.id] || Promise.resolve()).then(run, run)
    rowChain.current[r.id] = p
    return p
  }

  // Excel-like cells (Chart No, Delivery Date)
  const saveCell = (r: any, field: 'chartNumber' | 'deliveryDate', value: string): Promise<boolean> => {
    const fmsPatch: Record<string, any> = { [field]: value || null }
    if (field === 'deliveryDate') fmsPatch.deliveryDateEnteredAt = value ? new Date().toISOString() : null
    return patchRow(r, fmsPatch)
  }

  const setFabricRequired   = (r: any, value: string) => patchRow(r, { fabricRequired: value })
  const setFabricSupervisor = (r: any, value: string) => patchRow(r, { fabricRequiredSupervisor: value })
  const markFabricReceived  = (r: any) => patchRow(r, { fabricReceivedAt: new Date().toISOString() }, `✓ ${r.id} Fabric Received`)

  // 1st Submission — ticking opens the Lab Number popup (needed before it
  // saves as submitted); unticking clears the tick. Lab Numbers already
  // entered stay stored so re-ticking can reuse them.
  const openLabNumberModal = (r: any) => {
    const existing = r.fms_data?.labNumbers || []
    setLabNumberRows(existing.length > 0 ? existing : [''])
    setLabNumberModal(r); setLabNoMsg(''); setLabNoIndex(null)
    labApi({ type: 'lab_numbers' }).then(j => setLabNoIndex(j.ok ? j.data || [] : [])).catch(() => setLabNoIndex([]))
  }
  // why a typed Lab Number can't be used ('' = fine): typed twice here, or on another request
  const labNoProblem = (idx: number): string => {
    const k = labNoKey(labNumberRows[idx])
    if (!k || !labNumberModal) return ''
    const first = labNumberRows.findIndex(v => labNoKey(v) === k)
    if (first !== idx) return `typed twice (same as row ${first + 1})`
    const u = (labNoIndex || []).find(x => x.key === k && x.id !== labNumberModal.id)
    return u ? `already used on ${u.id} (${[u.unit, u.party, u.shade].filter(Boolean).join(' · ')})` : ''
  }
  const addLabNumberRow = () => setLabNumberRows(prev => [...prev, ''])
  const removeLabNumberRow = (idx: number) => setLabNumberRows(prev => prev.filter((_, i) => i !== idx))
  const updateLabNumberRow = (idx: number, value: string) => setLabNumberRows(prev => prev.map((v, i) => i === idx ? value : v))

  // waits for the server here (not in the background): a Lab Number taken by
  // another request must be fixed in the popup, so it stays open until saved
  const saveLabNumbers = async () => {
    if (!labNumberModal || labNoSaving) return
    const r = labNumberModal
    const cleaned = labNumberRows.map(v => v.trim()).filter(Boolean)
    if (cleaned.length === 0) { setLabNoMsg('Enter at least one Lab Number.'); return }
    const bad = labNumberRows.map((_, i) => labNoProblem(i)).find(Boolean)
    if (bad) { setLabNoMsg('Fix the red Lab Number first — ' + bad); return }
    setLabNoSaving(true); setLabNoMsg('')
    try {
      const res = await labPost({ action: 'merge_fms', id: r.id, fmsPatch: { labNumbers: cleaned, firstSubmissionAt: new Date().toISOString() } })
      if (!res.ok) {
        setLabNoMsg(res.error || 'Not saved')
        if (res.duplicate) labApi({ type: 'lab_numbers' }).then(j => j.ok && setLabNoIndex(j.data || []))
        return
      }
      setRequests(prev => prev.map(x => x.id === r.id ? { ...x, fms_data: res.fms_data } : x))
      showToast(`✓ ${r.id} 1st Submission marked`)
      setLabNumberModal(null)
    } catch { setLabNoMsg('Not saved: network error') }
    finally { setLabNoSaving(false) }
  }

  const toggleFirstSubmission = (r: any, checked: boolean) => {
    if (checked) openLabNumberModal(r)
    else patchRow(r, { firstSubmissionAt: null })
  }

  const toggleLabApproval = (r: any, checked: boolean) => patchRow(r, { labApprovalAt: checked ? new Date().toISOString() : null })

  const saveDetails = () => {
    if (!detailsModal) return
    patchRow(detailsModal, { lValue: detailsForm.lValue ?? '', aValue: detailsForm.aValue ?? '', bValue: detailsForm.bValue ?? '', deValue: detailsForm.deValue ?? '', remark: detailsForm.remark ?? '' }, `✓ ${detailsModal.id} Lab values saved`)
    setDetailsModal(null)
  }

  const saveSettings = async () => {
    const keys = ['fabric_received_days', 'delivery_date_days', 'first_submission_days', 'lab_approval_days', 'requested_overdue_days', 'issue_reply_overdue_days', 'dispatch_days', 'dispatch_receive_days', 'party_dispatch_days', 'liquor_ratio']
    const val = (k: string) => k === 'liquor_ratio' ? String(Math.max(1, parseFloat(settingsDraft[k]) || 8)) : String(Math.max(0, parseInt(settingsDraft[k]) || 0))
    for (const k of keys) {
      const v = val(k)
      if (v === String(settings[k])) continue
      const r = await labPost({ action: 'update_setting', key: k, value: v })
      if (!r.ok) { alert('Settings NOT saved: ' + (r.error || 'Unknown error')); return }
    }
    setSettings(p => ({ ...p, ...Object.fromEntries(keys.map(k => [k, val(k)])) }))
    setSettingsOpen(false)
    showToast('✓ Planned-date rules saved')
  }

  // Delete from Lab FMS → back to the Lab Requested page (ticks + FMS progress cleared)
  const returnToRequested = async (r: any) => {
    const fd = r.fms_data || {}
    const done = [fd.fabricReceivedAt && 'Fabric Received', fd.deliveryDate && 'Delivery Date', fd.firstSubmissionAt && '1st Submission', fd.labApprovalAt && 'Lab Approval'].filter(Boolean)
    if (!confirm(`Remove ${r.id} from Lab FMS?\n\nIt goes back to Lab Requested — Sample Received and Parameters OK are cleared and have to be done again.` +
      (done.length ? `\n\n⚠ Its FMS progress is cleared too: ${done.join(', ')}.` : ''))) return
    setRequests(prev => prev.filter(x => x.id !== r.id))
    pendingSaves.current++
    let err = ''
    try {
      const res = await labPost({ action: 'return_to_requested', id: r.id })
      if (!res.ok) err = res.error || 'Unknown error'
    } catch { err = 'network error' }
    finally { pendingSaves.current-- }
    if (err) { showToast(`⚠ ${r.id} NOT removed: ${err}`); load(true); return }
    showToast(`✓ ${r.id} is back on Lab Requested`)
  }

  // ── Planned-date calculations ──────────────────────────────────────────

  // planned dates count working days (lib/labPlan.ts: Holiday Master + Sundays)
  const planOf = (r: any) => plannedDates(r, settings, workDays)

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

  const view = bar.apply(requests, indents)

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
        <span style={{ fontWeight: 700, textTransform: 'uppercase', fontSize: 10 }}>Planned-date rules (working days):</span>
        <span>Fabric Received = FMS Date + {settings.fabric_received_days}d</span>
        <span>Delivery Date = Fabric Actual / FMS Date + {settings.delivery_date_days}d</span>
        <span>1st Submission = Delivery Date + {settings.first_submission_days}d</span>
        <span>Sent = Submission + {settings.dispatch_days}d</span>
        <span>Received = Sent + {settings.dispatch_receive_days}d</span>
        <span>To party = Received + {settings.party_dispatch_days}d</span>
        <span>Lab Approval = To party (or Received) + {settings.lab_approval_days}d</span>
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
              ['dispatch_days', '5. Lab dip sent', '1st Submission +'],
              ['dispatch_receive_days', '6. Received by branch', 'Sent +'],
              ['party_dispatch_days', '7. Dispatched to party', 'Received +'],
              ['liquor_ratio', 'Recipe cost: liquor ratio', '1 :'],
            ] as [string, string, string][]).map(([k, label, rule]) => (
              <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 13 }}>
                <span style={{ fontWeight: 700, minWidth: 140 }}>{label}</span>
                <span style={{ color: 'var(--text-secondary)', flex: 1 }}>= {rule}</span>
                <input type="number" min="0" value={settingsDraft[k] ?? ''} onChange={e => setSettingsDraft(p => ({ ...p, [k]: e.target.value }))}
                  style={{ width: 64, textAlign: 'center' }} />
                <span>{k === 'liquor_ratio' ? '(g/L lines)' : 'day(s)'}</span>
              </div>
            ))}
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 12 }}>Only an admin can change these. They apply to every request in Lab FMS and on the PC page. Days are working days: Holiday Master holidays and Sundays (Factory Settings) are skipped.</div>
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

      <LabBar bar={bar} view={view} name="Lab FMS" doneLabel="Show completed" doneHint="requests of the last 30 days — pick dates for older" />
      <LabRefresh load={() => load(true)} />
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
              {view.rows.map((r, i) => {
                const fd = r.fms_data || {}
                const pl = planOf(r)
                const fPlanned = pl.fabric, dPlanned = pl.delivery, sPlanned = pl.submission, aPlanned = pl.approval
                const deliveryDone = !!(fd.chartNumber && fd.deliveryDate)
                return (
                <tr key={r.id} style={{
                  background: i % 2 === 0 ? 'var(--bg-primary)' : 'var(--bg-secondary)',
                  borderBottom: '1px solid var(--border-light)' }}>
                  <td style={td}><RequestLink id={r.id} /></td>
                  <td style={td}><IndentLink id={r.indent_id} /></td>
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
                    <select value={fd.fabricRequired || ''}
                      onChange={e => { setFabricRequired(r, e.target.value); e.target.blur() }}
                      style={{ fontSize: 11, padding: '3px 6px', border: '1px solid var(--border-medium)', borderRadius: 4 }}>
                      <option value="">Choose</option>
                      <option value="Yes">Yes</option>
                      <option value="No">No</option>
                    </select>
                    {fd.fabricRequired === 'Yes' && (
                      <select value={fd.fabricRequiredSupervisor || ''}
                        onChange={e => { setFabricSupervisor(r, e.target.value); e.target.blur() }}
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
                        ? <button className="xs primary" onClick={() => markFabricReceived(r)}>Received ✓</button>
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
                    <input type="checkbox" checked={!!fd.firstSubmissionAt}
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
                    <input type="checkbox" checked={!!fd.labApprovalAt}
                      onChange={e => toggleLabApproval(r, e.target.checked)} />
                  </td>
                  <td style={{ ...td, background: '#E1BEE7',
                    color: !fd.labApprovalAt && aPlanned && now > aPlanned.getTime() ? 'var(--danger)' : 'inherit' }}>
                    {delay(aPlanned, fd.labApprovalAt, now)}
                  </td>

                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button className="xs" onClick={() => { setDetailsModal(r); setDetailsForm(fd) }}>L/A/B/DE</button>
                    <button className="xs danger" style={{ marginLeft: 4 }} title="Send back to Lab Requested"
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
              <button className="primary" onClick={saveDetails}>✓ Save</button>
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
            {labNumberRows.map((val, idx) => { const problem = labNoProblem(idx); return (
              <div key={idx} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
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
                    border: `1px solid ${problem ? '#DC2626' : 'var(--border-medium)'}`, background: problem ? '#FEF2F2' : undefined, borderRadius: 6 }} />
                <button className="xs" onClick={() => removeLabNumberRow(idx)}
                  disabled={labNumberRows.length === 1}
                  style={{ opacity: labNumberRows.length === 1 ? 0.3 : 1 }}>✕</button>
              </div>
              {problem && <div style={{ fontSize: 11, color: '#B91C1C', fontWeight: 600, marginTop: 3 }}>✕ {val.trim()} is {problem}</div>}
              </div>
            ) })}
            {labNoIndex === null && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 6 }}>Checking Lab Numbers already used…</div>}
            {labNoMsg && <div style={{ fontSize: 12, color: '#B91C1C', fontWeight: 600, background: '#FEF2F2', borderRadius: 6, padding: '6px 10px', marginBottom: 8 }}>⚠ {labNoMsg}</div>}
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', margin: '-2px 0 8px' }}>Enter = next / new row · Enter on an empty last row = Save</div>
            <button className="small" onClick={addLabNumberRow} style={{ marginBottom: 14 }}>
              + Add Another Lab Number
            </button>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setLabNumberModal(null)}>Cancel</button>
              <button className="primary" onClick={saveLabNumbers} disabled={labNoSaving}>{labNoSaving ? 'Saving…' : '✓ Save & Mark Submitted'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const td: React.CSSProperties = { padding: '6px 8px', fontSize: 11, color: 'var(--text-primary)', whiteSpace: 'nowrap' }
