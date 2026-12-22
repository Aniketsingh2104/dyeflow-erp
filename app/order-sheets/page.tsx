'use client'
// Order Sheets — the units' sheets (each unit fills its own sheet and sends rows
// to Pending Approvals). One row per sheet with what is on it now, counted from
// the sheet rows themselves (GET /api/order-sheets?summary=1):
//   rows      total · draft · waiting (new + edit requests) · rejected · orders
//   orders    made from the sheet · still open · kg
//   logins    the unit logins that can open the sheet (User Management → sheets)
// Closed: the unit can't add or send new rows (edit requests on its orders still
// go). Delete: only a sheet none of whose rows became an order — else Close.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import RecordGrid, { RGCol, rgBtn } from '@/components/RecordGrid'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import { getActiveUserRecord } from '@/lib/permissions'

const p2 = (n: number) => String(n).padStart(2, '0')
const dmy = (s?: string | null) => { if (!s) return ''; const d = new Date(s); return isNaN(+d) ? '' : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}` }
const dmyhm = (s?: string | null) => { if (!s) return ''; const d = new Date(s); return isNaN(+d) ? '' : `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}` }
const ageMs = (s?: string | null) => { if (!s) return 0; const ms = Date.now() - new Date(s).getTime(); return isNaN(ms) || ms < 0 ? 0 : ms }
const age = (s?: string | null) => { const ms = ageMs(s); if (!ms) return ''; const h = Math.floor(ms / 3600000)
  return h < 1 ? `${Math.max(1, Math.floor(ms / 60000))} min` : h < 24 ? `${h} h` : `${Math.floor(h / 24)} day${h >= 48 ? 's' : ''}` }
const kg = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 })
const STATUS_TEXT: Record<string, string> = { draft: 'Draft', pending: 'Waiting approval', approving: 'Waiting approval', 'edit-request': 'Edit requested',
  rejected: 'Rejected', approved: 'Order', 'edit-accepted': 'Order (edit accepted)' }

export default function OrderSheetsPage() {
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => { setIsAdmin(getActiveUserRecord()?.role === 'admin') }, [])
  const [sheets, setSheets] = useState<any[]>([])
  const [units, setUnits] = useState<string[]>([])
  const [customers, setCustomers] = useState<string[]>([])
  const [loaded, setLoaded] = useState(false)
  const [tab, setTab] = useState('active')
  const [toast, setToast] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 4000) }

  const load = useCallback(async () => {
    const res = await fetch('/api/order-sheets?summary=1', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (res?.ok) { setSheets(res.data || []); setUnits(res.units || []); setCustomers(res.customers || []); setLoaded(true) }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())

  const post = (body: any) => fetch('/api/order-sheets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))

  const active = sheets.filter(s => s.status !== 'Closed')
  const waiting = sheets.reduce((t, s) => t + (s.rows?.pending || 0) + (s.rows?.edits || 0), 0)
  const madeMonth = sheets.reduce((t, s) => t + (s.orders?.thisMonth || 0), 0)
  const openOrders = sheets.reduce((t, s) => t + (s.orders?.open || 0), 0)
  const oldest = sheets.map(s => s.oldestWait).filter(Boolean).sort()[0] || null

  const toggle = async (s: any) => {
    const to = s.status === 'Closed' ? 'Active' : 'Closed'
    if (to === 'Closed' && !confirm(`Close "${s.title}"?\n\nThe unit can't add or send new rows any more. Its orders and edit requests carry on. You can reopen it any time.`)) return
    setBusy(p => ({ ...p, [s.id]: true }))
    const res = await post({ action: 'toggle_status', id: s.id, status: to })
    setBusy(p => ({ ...p, [s.id]: false }))
    if (!res.ok) { alert('Not changed: ' + (res.error || 'unknown error')); return }
    say(to === 'Closed' ? `"${s.title}" closed` : `"${s.title}" open again`); load()
  }
  const remove = async (s: any) => {
    const n = s.rows?.total || 0
    if (!confirm(`Delete "${s.title}"?\n\n${n ? `Its ${n} row${n > 1 ? 's' : ''} (none of them an order) will be deleted too.` : 'It has no rows.'} This can't be undone.`)) return
    const res = await post({ action: 'delete', id: s.id })
    if (!res.ok) { alert('Not deleted: ' + (res.error || 'unknown error')); load(); return }
    say(`"${s.title}" deleted`); load()
  }
  const excel = async (s: any) => {
    setBusy(p => ({ ...p, ['x' + s.id]: true }))
    const res = await fetch(`/api/sheet-rows?sheet_id=${s.id}`, { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    setBusy(p => ({ ...p, ['x' + s.id]: false }))
    if (!res?.ok) { alert('Could not read the sheet: ' + (res?.error || 'network error')); return }
    const info = res.orderInfo || {}
    const head = ['Row', 'Party', 'Sub Party', 'Sales Person', 'Article', 'Blend', 'Width', 'GSM', 'Color', 'Lab No', 'Lot No', 'Challan No',
      'Qty KG', 'Qty MTR', 'No. of Taka', 'Type of Finish', 'Type of Packing', 'Remarks', 'Status', 'Reason', 'Sent on', 'Order No', 'Order status', 'Order at', 'Delivery']
    const body = (res.data || []).filter((r: any) => !r.isBatchRow).map((r: any) => {
      const o = info[r.orderNumber] || null
      return [r.rowIndex + 1, r.party, r.subParty, r.salesPerson, r.article, r.blend, r.width, r.gsm, r.color, r.labNo, r.lotNo, r.challanNo,
        r.qtyKg === '' ? null : Number(r.qtyKg), r.qtyMtr === '' ? null : Number(r.qtyMtr), r.noOfTa === '' ? null : Number(r.noOfTa),
        r.typeOfFinish, r.typeOfPacking, r.remarks, STATUS_TEXT[r.approvalStatus] || r.approvalStatus, r.rejectionReason, dmyhm(r.submittedOn),
        r.orderNumber, o?.status || '', (o?.at || []).join(', '), o?.delivery ? dmy(o.delivery) : (r.deliveryDate ? dmy(r.deliveryDate) : '')]
    })
    const ws = XLSX.utils.aoa_to_sheet([head, ...body]); ws['!cols'] = head.map((h, i) => ({ wch: i === 0 ? 6 : [2, 4].includes(i) ? 30 : 14 }))
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, String(s.title).slice(0, 31).replace(/[\\/?*[\]:]/g, ' '))
    XLSX.writeFile(wb, `${String(s.title).replace(/[^a-z0-9]+/ig, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  const nil = <span className="ord-nil">—</span>
  const cols: RGCol[] = [
    { key: 'sheet', label: 'Sheet', width: 210, pin: true, sort: r => String(r.title).toLowerCase(), text: r => `${r.title} ${r.assigned_to}`,
      render: r => <div><a href={`/sheet?id=${r.id}`} style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{r.title}</a>
        <div className="ord-tiny">{r.assigned_to || 'no unit'}{r.assigned_to && !r.unitOk ? <span style={{ color: '#B45309' }}> · not a Lab unit</span> : ''}</div></div> },
    { key: 'status', label: 'Status', width: 84, sort: r => r.status,
      render: r => <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 8, ...(r.status === 'Closed' ? { background: '#F1F5F9', color: '#64748B' } : { background: '#DCFCE7', color: '#15803D' }) }}>{r.status === 'Closed' ? 'Closed' : 'Active'}</span> },
    { key: 'logins', label: 'Who can open', width: 190, text: r => (r.logins || []).join(' '),
      render: r => (r.logins || []).length ? <div><b>{r.logins.join(', ')}</b><div className="ord-tiny">+ office staff and admins</div></div>
        : <div><span style={{ fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 8, background: '#FEF3C7', color: '#92400E' }}>No unit login</span>
            <div className="ord-tiny">only office staff and admins · tick it in User Management</div></div> },
    { key: 'rows', label: 'Rows', width: 170, sort: r => r.rows?.total || 0, title: 'every row on the sheet, by where it is',
      render: r => { const x = r.rows || {}
        return <div><b>{x.total || 0}</b><div className="ord-tiny">{[x.draft ? `${x.draft} draft` : '', x.orders ? `${x.orders} orders` : '', x.rejected ? `${x.rejected} rejected` : ''].filter(Boolean).join(' · ') || 'empty'}</div></div> } },
    { key: 'waiting', label: 'Waiting approval', width: 170, sort: r => (r.rows?.pending || 0) + (r.rows?.edits || 0),
      render: r => { const n = (r.rows?.pending || 0) + (r.rows?.edits || 0)
        return !n ? <span className="ord-tiny" style={{ color: '#15803D', fontWeight: 600 }}>✓ nothing waiting</span>
          : <a href="/pending-approvals" style={{ textDecoration: 'none' }}><b style={{ color: '#185FA5' }}>{[r.rows.pending ? `${r.rows.pending} new` : '', r.rows.edits ? `${r.rows.edits} edit${r.rows.edits > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')}</b>
            <div className="ord-tiny" style={ageMs(r.oldestWait) > 86400000 ? { color: '#B91C1C', fontWeight: 700 } : undefined}>oldest {age(r.oldestWait)}</div></a> } },
    { key: 'sent', label: 'Last sent', width: 110, sort: r => r.lastSent || null,
      render: r => r.lastSent ? <div>{dmy(r.lastSent)}<div className="ord-tiny">{age(r.lastSent)} ago</div></div> : nil },
    { key: 'orders', label: 'Orders', width: 150, sort: r => r.orders?.made || 0,
      render: r => { const o = r.orders || {}
        return o.made ? <div><b>{o.made}</b> made<div className="ord-tiny">{o.open} open · {kg(o.kg || 0)} kg{o.thisMonth ? ` · ${o.thisMonth} this month` : ''}</div></div> : nil } },
    { key: 'created', label: 'Created', width: 96, sort: r => r.created_at, render: r => dmy(r.created_at) },
    { key: 'act', label: '', width: 270, noFilter: true, render: r => <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
        <a href={`/sheet?id=${r.id}`} style={{ ...rgBtn('blue'), textDecoration: 'none' }}>📋 Open</a>
        <button style={rgBtn('grey')} disabled={busy['x' + r.id]} onClick={() => excel(r)}>{busy['x' + r.id] ? '…' : '⬇ Excel'}</button>
        {isAdmin && <button style={rgBtn('grey')} disabled={busy[r.id]} onClick={() => toggle(r)}>{r.status === 'Closed' ? '↺ Reopen' : 'Close'}</button>}
        {isAdmin && (r.orders?.made ? <button style={{ ...rgBtn('grey'), opacity: .5, cursor: 'not-allowed' }} title={`${r.orders.made} rows are orders — close the sheet instead`} disabled>Delete</button>
          : <button style={rgBtn('red')} onClick={() => remove(r)}>Delete</button>)}
      </div> },
  ]

  return (
    <>
      <RecordGrid code="OS" color="#0F766E" title="Order Sheets"
        subtitle="Each unit fills its own sheet and sends rows to Pending Approvals"
        kpis={[{ label: 'Active sheets', value: active.length },
          { label: 'Waiting approval', value: waiting, color: waiting ? '#185FA5' : undefined },
          { label: 'Orders this month', value: madeMonth },
          { label: 'Open orders from sheets', value: openOrders }]}
        headerRight={isAdmin ? <button className="primary" onClick={() => setCreateOpen(true)}>+ New order sheet</button> : undefined}
        tabs={[{ key: 'active', label: 'Active', match: (r: any) => r.status !== 'Closed', dot: waiting > 0 },
          { key: 'closed', label: 'Closed', match: (r: any) => r.status === 'Closed' }, { key: 'all', label: 'All', match: () => true }]}
        defaultTab="active" tab={tab} onTab={setTab}
        rows={sheets} columns={cols} idOf={r => r.id} prefPage="order-sheets" noun="sheet"
        searchPlaceholder="Search sheet, unit, login…" searchFields={r => [r.title, r.assigned_to, ...(r.logins || [])]}
        onRefresh={load} toast={toast}
        legend={<>Counts come from the sheet rows themselves · Closed = the unit can&apos;t add or send new rows (edit requests on its orders still go) · Delete only for a sheet with no orders on it{oldest ? ` · oldest row waiting: ${age(oldest)}` : ''}</>}
        emptyText={loaded ? 'No order sheets yet.' : 'Loading…'} />
      {createOpen && <CreateModal units={units} customers={customers} onClose={() => setCreateOpen(false)}
        onSaved={t => { setCreateOpen(false); say(`✓ "${t}" made — tick it for the unit's login in Setup → User Management`); load() }} post={post} />}
    </>
  )
}

function CreateModal({ units, customers, onClose, onSaved, post }: { units: string[]; customers: string[]; onClose: () => void; onSaved: (title: string) => void; post: (b: any) => Promise<any> }) {
  const [title, setTitle] = useState('')
  const [unit, setUnit] = useState('')
  const [busy, setBusy] = useState(false)
  const isUnit = useMemo(() => units.some(u => u.trim().toLowerCase() === unit.trim().toLowerCase()), [units, unit])
  const save = async () => {
    if (!title.trim() || !unit.trim()) { alert('Title and unit / party are needed.'); return }
    setBusy(true)
    const res = await post({ action: 'create', title: title.trim(), assignedTo: unit.trim() })
    setBusy(false)
    if (!res.ok) { alert('Not made: ' + (res.error || 'unknown error')); return }
    onSaved(title.trim())
  }
  return (
    <div className="modal-overlay" onClick={() => !busy && onClose()}>
      <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">New order sheet</span><button className="small" onClick={onClose}>✕</button></div>
        <div className="form-group" style={{ marginBottom: 12 }}><label>Sheet title *</label>
          <input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. EMB Order Sheet" /></div>
        <div className="form-group" style={{ marginBottom: 6 }}><label>Unit / party *</label>
          <input list="os-units" value={unit} onChange={e => setUnit(e.target.value)} placeholder="Pick a Lab unit or a party" />
          <datalist id="os-units">{units.map(u => <option key={'u' + u} value={u}>Lab unit</option>)}{customers.map(c => <option key={'c' + c} value={c}>Customer Master</option>)}</datalist></div>
        <div style={{ fontSize: 11.5, marginBottom: 14, color: !unit.trim() ? 'var(--text-tertiary)' : isUnit ? '#15803D' : '#B45309' }}>
          {!unit.trim() ? `Lab units: ${units.join(', ')}` : isUnit ? '✓ Lab unit — the sheet shows its Lab dips and the customer list' : '⚠ Not a Lab unit — the sheet works, without Lab dips and the customer list'}</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="primary" disabled={busy} onClick={save} style={{ flex: 1 }}>{busy ? 'Making…' : '✓ Make sheet'}</button>
          <button onClick={onClose} style={{ flex: 1 }}>Cancel</button>
        </div>
      </div>
    </div>
  )
}
