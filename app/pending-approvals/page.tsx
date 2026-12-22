'use client'
// Pending Approvals — rows the units send from their Order Sheets.
//   New orders     → Approve makes the order on the server (approve_row: the row is
//                     claimed first, so a double click can never make two orders)
//   Edit requests  → Accept puts the new values on the order (accept_edit);
//                     Reject puts the original values back (reject_edit)
//   Rejected       → rows sent back to the unit in the last 30 days, not sent again yet
//   Approved       → orders made from the sheets in the last 7 days
// Checks (warnings only — approving is still allowed): challan + lot already on an
// order or on another row here, Lab No not the approved one in Lab, party not in
// Customer Master, article without supervisor, lot not in Greige (from the Greige
// "check from" date). Everything comes from one call: GET /api/sheet-rows?approvals=1
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import RecordGrid, { RGCol, rgBtn } from '@/components/RecordGrid'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import { usePageEdit } from '@/components/PageGuard'

// edit_history keys (sheet column index) → field
const COLS: Record<number, { label: string; key: string }> = {
  2: { label: 'Party', key: 'party' }, 3: { label: 'Sub Party', key: 'subParty' }, 4: { label: 'Sales Person', key: 'salesPerson' },
  5: { label: 'Article', key: 'article' }, 6: { label: 'Blend', key: 'blend' }, 7: { label: 'Width', key: 'width' }, 8: { label: 'GSM', key: 'gsm' },
  9: { label: 'Color', key: 'color' }, 10: { label: 'Lab No', key: 'labNo' }, 11: { label: 'Lot No', key: 'lotNo' }, 12: { label: 'Challan No', key: 'challanNo' },
  13: { label: 'Qty (KG)', key: 'qtyKg' }, 14: { label: 'Qty (MTR)', key: 'qtyMtr' }, 15: { label: 'No. of Taka', key: 'noOfTaka' },
  16: { label: 'Type of Finish', key: 'typeOfFinish' }, 17: { label: 'Type of Packing', key: 'typeOfPacking' }, 18: { label: 'Remarks', key: 'remarks' },
}
const p2 = (n: number) => String(n).padStart(2, '0')
const dmy = (s?: string | null) => { if (!s) return ''; const d = new Date(s); return isNaN(+d) ? String(s) : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}` }
const dmyhm = (s?: string | null) => { if (!s) return ''; const d = new Date(s); return isNaN(+d) ? String(s) : `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}` }
const ageMs = (s?: string | null) => { if (!s) return 0; const ms = Date.now() - new Date(s).getTime(); return isNaN(ms) || ms < 0 ? 0 : ms }
const age = (s?: string | null) => { const ms = ageMs(s); if (!ms) return ''; const h = Math.floor(ms / 3600000)
  return h < 1 ? `${Math.max(1, Math.floor(ms / 60000))} min` : h < 24 ? `${h} h` : `${Math.floor(h / 24)} day${h >= 48 ? 's' : ''}` }
const txt = (v: any) => v == null || v === '' ? '' : String(v)
const nf = (v: any) => { const n = Number(v); return v == null || v === '' || !isFinite(n) ? txt(v) : n.toLocaleString('en-IN', { maximumFractionDigits: 1 }) }
const lotKey = (v: any) => String(v ?? '').toUpperCase().replace(/^.*\//, '').replace(/[^0-9A-Z]/g, '')
const keyOf = (r: any) => `${String(r.challanNo || '').trim().toLowerCase()}|${lotKey(r.lotNo)}`
const NOT_LAB = /^(pending|rfd|na|n\/a|-|)$/i

type Check = { level: 'red' | 'amber' | 'grey'; text: string }
const CHK: Record<Check['level'], React.CSSProperties> = {
  red: { background: '#FEE2E2', color: '#B91C1C' }, amber: { background: '#FEF3C7', color: '#92400E' }, grey: { background: '#F1F5F9', color: '#475569' },
}

export default function PendingApprovalsPage() {
  const { canEdit } = usePageEdit()
  const [rows, setRows] = useState<any[]>([])
  const [loaded, setLoaded] = useState(false)
  const [tab, setTab] = useState('new')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null)
  const [reject, setReject] = useState<any>(null)
  const [toast, setToast] = useState('')
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 4000) }

  const load = useCallback(async () => {
    const res = await fetch('/api/sheet-rows?approvals=1', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (res?.ok) { setRows(res.rows || []); setLoaded(true) }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())

  const post = (body: any) => fetch('/api/sheet-rows', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
  const mark = (id: string, v: boolean) => setBusy(p => ({ ...p, [id]: v }))

  // checks: the server's facts + challan / lot twice in this list
  const list = useMemo(() => {
    const open = rows.filter(r => r.status === 'pending' || r.status === 'edit-request')
    const byKey = new Map<string, any[]>()
    for (const r of open) { const k = keyOf(r); if (k !== '|') byKey.set(k, [...(byKey.get(k) || []), r]) }
    return rows.map(r => {
      const c = r.checks || {}, out: Check[] = []
      const dup = (c.dup || []) as { no: string; color?: string }[]
      if (dup.length) out.push({ level: 'red', text: `Challan + lot already on ${dup.map(d => d.no + (d.color ? ` (${d.color})` : '')).join(', ')}` })
      if (r.status === 'pending') {
        const twin = (byKey.get(keyOf(r)) || []).filter(x => x.id !== r.id)
        if (twin.length) out.push({ level: 'amber', text: `Same challan + lot as row ${twin.map(x => x.rowIndex + 1).join(', ')} here` })
      }
      if (c.lab === 'not') out.push({ level: 'amber', text: 'Lab No is in Lab but not the approved one' })
      else if (NOT_LAB.test(String(r.labNo || '').trim())) out.push({ level: 'grey', text: `Lab No ${txt(r.labNo) || 'blank'}` })
      if (c.inMaster === false) out.push({ level: 'amber', text: 'Party not in Customer Master' })
      if (c.greige === 0) out.push({ level: 'amber', text: 'Lot not in Greige for this party' })
      if (!c.sup) out.push({ level: 'grey', text: 'No supervisor for this article' })
      return { ...r, checkList: out, waitFrom: r.status === 'edit-request' ? (r.editRequestedOn || r.submittedOn) : r.submittedOn }
    })
  }, [rows])

  const newRows = list.filter(r => r.status === 'pending')
  const editRows = list.filter(r => r.status === 'edit-request')
  const oldest = [...newRows, ...editRows].sort((a, b) => ageMs(b.waitFrom) - ageMs(a.waitFrom))[0]
  const rejected = list.filter(r => r.status === 'rejected').length

  // ── actions ──
  const approveOne = async (r: any) => {
    mark(r.id, true)
    const res = await post({ action: 'approve_row', id: r.id })
    mark(r.id, false)
    if (!res.ok) { alert('Not approved: ' + (res.error || 'unknown error')); load(); return }
    say(`✓ Order ${res.order_number} made — ${r.subParty || r.party} · ${r.article} · ${r.color}`); load()
  }
  const approveSelected = async () => {
    const todo = newRows.filter(r => sel.has(r.id))
    if (!todo.length || !confirm(`Approve ${todo.length} row${todo.length > 1 ? 's' : ''} and make ${todo.length > 1 ? 'the orders' : 'the order'}?`)) return
    setBulk({ done: 0, total: todo.length })
    const errs: string[] = []
    for (let i = 0; i < todo.length; i++) {
      const res = await post({ action: 'approve_row', id: todo[i].id })
      if (!res.ok) errs.push(`Row ${todo[i].rowIndex + 1}: ${res.error}`)
      setBulk({ done: i + 1, total: todo.length })
    }
    setBulk(null); setSel(new Set())
    if (errs.length) alert(errs.join('\n'))
    say(errs.length ? `✓ ${todo.length - errs.length} approved · ${errs.length} not approved` : `✓ ${todo.length} order${todo.length > 1 ? 's' : ''} made`); load()
  }
  const acceptEdit = async (r: any) => {
    if (!confirm(`Accept the change${r.changes.length > 1 ? 's' : ''} on ${r.orderNumber}?\n\n${r.changes.map((c: any) => `${c.label}: ${c.from || '—'} → ${c.to || '—'}`).join('\n')}`)) return
    mark(r.id, true)
    const res = await post({ action: 'accept_edit', id: r.id })
    mark(r.id, false)
    if (!res.ok) { alert('Not accepted: ' + (res.error || 'unknown error')); load(); return }
    say(`✓ ${r.orderNumber} updated`); load()
  }
  const sendReject = async (reason: string) => {
    const r = reject; if (!r) return
    mark(r.id, true)
    const res = await post({ action: r.status === 'edit-request' ? 'reject_edit' : 'reject_row', id: r.id, reason })
    mark(r.id, false)
    if (!res.ok) { alert('Not rejected: ' + (res.error || 'unknown error')); load(); return }
    setReject(null)
    say(r.status === 'edit-request' ? `Change not accepted — ${r.orderNumber} keeps its values` : `Row ${r.rowIndex + 1} sent back to ${r.sheet}`); load()
  }

  // ── cells ──
  const nil = <span className="ord-nil">—</span>
  const sheetCell = (r: any, showAge = true) => <div><b>{r.sheet}</b>
    <div className="ord-tiny">row {r.rowIndex + 1}{showAge && r.waitFrom ? <> · <span style={ageMs(r.waitFrom) > 86400000 ? { color: '#B91C1C', fontWeight: 700 } : undefined} title={dmyhm(r.waitFrom)}>waiting {age(r.waitFrom)}</span></> : ''}</div></div>
  const partyCell = (r: any) => <div><b>{r.subParty || r.party}</b><div className="ord-tiny">{[r.subParty ? r.party : '', r.salesPerson].filter(Boolean).join(' · ')}</div></div>
  const articleCell = (r: any) => <div><b>{txt(r.article) || nil}</b><div className="ord-tiny">{[r.blend, r.width ? `${r.width}"` : '', r.gsm ? `${r.gsm} GSM` : ''].filter(Boolean).join(' · ')}</div></div>
  const colourCell = (r: any) => <div><b>{txt(r.color) || nil}</b><div className="ord-tiny">Lab {txt(r.labNo) || '—'}</div></div>
  const lotCell = (r: any) => <div><b>{txt(r.lotNo) || nil}</b><div className="ord-tiny">{txt(r.challanNo)}</div></div>
  const qtyCell = (r: any) => <div><b>{nf(r.qtyKg) || nil}</b><div className="ord-tiny">{[r.noOfTaka ? `${r.noOfTaka} taka` : '', r.qtyMtr ? `${nf(r.qtyMtr)} m` : ''].filter(Boolean).join(' · ')}</div></div>
  const checksCell = (r: any) => !r.checkList.length ? <span className="ord-tiny" style={{ color: '#15803D', fontWeight: 600 }}>✓ no warnings</span>
    : <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>{r.checkList.map((c: Check, i: number) =>
        <span key={i} style={{ ...CHK[c.level], fontSize: 11, fontWeight: 600, padding: '1px 7px', borderRadius: 8, lineHeight: 1.45 }}>{c.text}</span>)}</div>
  const orderNow = (r: any) => {
    const o = r.order; if (!o?.status) return nil
    const split = (o.batches || 0) > 0 && !['new', 'assigned', 'splitting'].includes(o.status)
    const tone = o.status === 'hold' ? '#B45309' : split ? '#B91C1C' : '#475569'
    return <div><b style={{ color: tone }}>{o.status === 'hold' ? 'On hold' : split ? 'In production' : o.status === 'splitting' ? 'Being split' : 'Not split yet'}</b>
      <div className="ord-tiny">{split ? `${o.batches} batch${o.batches > 1 ? 'es' : ''}${o.stage ? ' · at ' + o.stage : ''}` : o.status}</div></div>
  }

  const newCols: RGCol[] = [
    { key: 'sheet', label: 'Sheet · row', width: 130, pin: true, sort: r => -ageMs(r.waitFrom), text: r => `${r.sheet} ${r.rowIndex + 1}`, render: r => sheetCell(r) },
    { key: 'party', label: 'Party', width: 190, sort: r => String(r.subParty || r.party || '').toLowerCase(), text: r => `${r.subParty} ${r.party} ${r.salesPerson}`, render: partyCell },
    { key: 'article', label: 'Article', width: 150, sort: r => String(r.article || '').toLowerCase(), text: r => `${r.article} ${r.blend}`, render: articleCell },
    { key: 'colour', label: 'Colour · Lab No', width: 140, sort: r => String(r.color || '').toLowerCase(), text: r => `${r.color} ${r.labNo}`, render: colourCell },
    { key: 'lot', label: 'Lot · Challan', width: 130, sort: r => String(r.lotNo || ''), text: r => `${r.lotNo} ${r.challanNo}`, render: lotCell },
    { key: 'qty', label: 'Qty kg', width: 80, num: true, sort: r => Number(r.qtyKg) || 0, text: r => String(r.qtyKg ?? ''), render: qtyCell },
    { key: 'finish', label: 'Finish · Packing', width: 130, text: r => `${r.typeOfFinish} ${r.typeOfPacking}`,
      render: r => <div>{txt(r.typeOfFinish) || nil}<div className="ord-tiny">{txt(r.typeOfPacking)}</div></div> },
    { key: 'delivery', label: 'Delivery', width: 80, sort: r => r.deliveryDate || null, render: r => r.deliveryDate ? dmy(r.deliveryDate) : nil },
    { key: 'remarks', label: 'Remarks', width: 100, render: r => txt(r.remarks) || nil },
    { key: 'checks', label: 'Checks', width: 220, sort: r => -r.checkList.filter((c: Check) => c.level !== 'grey').length, text: r => r.checkList.map((c: Check) => c.text).join(' '), render: checksCell },
    { key: 'act', label: '', width: 152, noFilter: true, render: r => canEdit ? <div style={{ display: 'flex', gap: 5 }}>
        <button style={rgBtn('green')} disabled={busy[r.id] || !!bulk} onClick={() => approveOne(r)}>{busy[r.id] ? '…' : '✓ Approve'}</button>
        <button style={rgBtn('red')} disabled={busy[r.id] || !!bulk} onClick={() => setReject(r)}>Reject</button></div> : null },
  ]
  const editCols: RGCol[] = [
    { key: 'sheet', label: 'Sheet · row', width: 150, pin: true, sort: r => -ageMs(r.waitFrom), text: r => `${r.sheet} ${r.rowIndex + 1}`, render: r => sheetCell(r) },
    { key: 'order', label: 'Order', width: 130, sort: r => r.orderNumber, text: r => r.orderNumber,
      render: r => <div><b style={{ color: '#185FA5' }}>{r.orderNumber}</b><div className="ord-tiny">{r.editRequestedBy ? `asked by ${r.editRequestedBy}` : ''}</div></div> },
    { key: 'item', label: 'Item', width: 230, text: r => `${r.subParty} ${r.article} ${r.color}`,
      render: r => <div><b>{r.subParty || r.party}</b><div className="ord-tiny">{[r.article, r.color, r.lotNo, r.qtyKg ? `${nf(r.qtyKg)} kg` : ''].filter(Boolean).join(' · ')}</div></div> },
    { key: 'changes', label: 'Change asked', width: 280, text: r => r.changes.map((c: any) => `${c.label} ${c.from} ${c.to}`).join(' '),
      render: r => !r.changes.length ? <span className="ord-tiny">no change found — the unit may have taken it back</span>
        : <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>{r.changes.map((c: any) => <div key={c.label} style={{ fontSize: 12 }}>
            <span className="ord-tiny" style={{ display: 'inline-block', minWidth: 74 }}>{c.label}</span>{' '}
            <span style={{ background: '#FEE2E2', color: '#991B1B', textDecoration: 'line-through', padding: '0 4px', borderRadius: 3 }}>{c.from || '—'}</span> →{' '}
            <b style={{ background: '#DCFCE7', color: '#166534', padding: '0 4px', borderRadius: 3 }}>{c.to || '—'}</b></div>)}</div> },
    { key: 'now', label: 'Order now', width: 150, text: r => r.order?.status || '', render: orderNow },
    { key: 'checks', label: 'Checks', width: 220, text: r => r.checkList.map((c: Check) => c.text).join(' '), render: checksCell },
    { key: 'act', label: '', width: 170, noFilter: true, render: r => canEdit ? <div style={{ display: 'flex', gap: 5 }}>
        <button style={rgBtn('green')} disabled={busy[r.id] || !r.changes.length} onClick={() => acceptEdit(r)}>{busy[r.id] ? '…' : '✓ Accept'}</button>
        <button style={rgBtn('red')} disabled={busy[r.id]} onClick={() => setReject(r)}>Reject</button></div> : null },
  ]
  const rejCols: RGCol[] = [
    { key: 'sheet', label: 'Sheet · row', width: 150, pin: true, text: r => `${r.sheet} ${r.rowIndex + 1}`, render: r => sheetCell(r, false) },
    { key: 'item', label: 'Item', width: 260, text: r => `${r.subParty} ${r.article} ${r.color}`,
      render: r => <div><b>{r.subParty || r.party}</b><div className="ord-tiny">{[r.article, r.color, r.labNo ? 'Lab ' + r.labNo : ''].filter(Boolean).join(' · ')}</div></div> },
    { key: 'lot', label: 'Lot · Challan', width: 140, render: lotCell },
    { key: 'qty', label: 'Qty kg', width: 84, num: true, render: qtyCell },
    { key: 'reason', label: 'Reason sent back', width: 300, render: r => <span style={{ color: '#991B1B' }}>{txt(r.rejectionReason) || nil}</span> },
    { key: 'when', label: 'Sent back', width: 110, sort: r => r.receivedAt || null, render: r => <div>{dmyhm(r.receivedAt)}<div className="ord-tiny">{r.receivedAt ? age(r.receivedAt) + ' ago' : ''}</div></div> },
    { key: 'state', label: 'Now', width: 150, render: () => <span className="ord-tiny" style={{ color: '#B45309', fontWeight: 600 }}>waiting for the unit to fix and send again</span> },
  ]
  const apCols: RGCol[] = [
    { key: 'sheet', label: 'Sheet · row', width: 150, pin: true, text: r => `${r.sheet} ${r.rowIndex + 1}`, render: r => sheetCell(r, false) },
    { key: 'order', label: 'Order', width: 120, sort: r => r.orderNumber, text: r => r.orderNumber,
      render: r => <a href={`/orders?q=${encodeURIComponent(r.orderNumber)}`} style={{ color: '#185FA5', fontWeight: 700 }}>{r.orderNumber}</a> },
    { key: 'item', label: 'Item', width: 280, text: r => `${r.subParty} ${r.article} ${r.color}`,
      render: r => <div><b>{r.subParty || r.party}</b><div className="ord-tiny">{[r.article, r.color, r.labNo ? 'Lab ' + r.labNo : ''].filter(Boolean).join(' · ')}</div></div> },
    { key: 'lot', label: 'Lot · Challan', width: 140, render: lotCell },
    { key: 'qty', label: 'Qty kg', width: 84, num: true, sort: r => Number(r.qtyKg) || 0, render: qtyCell },
    { key: 'when', label: 'Approved', width: 110, sort: r => r.receivedAt || null, render: r => dmyhm(r.receivedAt) || nil },
    { key: 'now', label: 'Order now', width: 150, render: orderNow },
  ]

  const isNew = tab === 'new'
  const tabs = [
    { key: 'new', label: 'New orders', match: (r: any) => r.status === 'pending', dot: newRows.length > 0 },
    { key: 'edit', label: 'Edit requests', match: (r: any) => r.status === 'edit-request', dot: editRows.length > 0 },
    { key: 'rejected', label: 'Rejected · 30 d', match: (r: any) => r.status === 'rejected' },
    { key: 'approved', label: 'Approved · 7 d', match: (r: any) => r.status === 'approved' || r.status === 'edit-accepted' },
  ]
  const shown = list.map(r => ({ ...r, changes: Object.entries(r.editHistory || {}).map(([ci, old]) => {
    const m = COLS[parseInt(ci)]; return m ? { label: m.label, from: txt(old), to: txt(r[m.key]) } : null }).filter(Boolean) }))
  const nSel = newRows.filter(r => sel.has(r.id)).length
  const barExtra = isNew && canEdit ? <>
    {bulk ? <span style={{ fontSize: 12, fontWeight: 700, color: '#065F46' }}>Making orders… {bulk.done}/{bulk.total}</span>
      : <button className="ord-btn" disabled={!nSel} onClick={approveSelected}
          style={nSel ? { background: '#059669', borderColor: '#059669', color: '#fff', fontWeight: 700 } : undefined}>✓ Approve {nSel || ''} selected</button>}
    {nSel > 0 && !bulk && <button className="ord-btn" onClick={() => setSel(new Set())}>Clear</button>}
  </> : null

  return (
    <>
      <RecordGrid code="PA" color="#185FA5" title="Pending Approvals"
        subtitle="Rows the units send from their Order Sheets — approve to make the order"
        kpis={[{ label: 'New waiting', value: newRows.length, color: newRows.length ? '#185FA5' : undefined },
          { label: 'Oldest waiting', value: oldest ? age(oldest.waitFrom) : '—', color: oldest && ageMs(oldest.waitFrom) > 86400000 ? '#B91C1C' : undefined },
          { label: 'Edit requests', value: editRows.length, color: editRows.length ? '#B45309' : undefined },
          { label: 'Rejected · unit to fix', value: rejected }]}
        tabs={tabs} defaultTab="new" tab={tab} onTab={t => { setTab(t); setSel(new Set()) }}
        rows={shown} columns={tab === 'edit' ? editCols : tab === 'rejected' ? rejCols : tab === 'approved' ? apCols : newCols}
        idOf={r => r.id} prefPage={`pending-approvals-${tab}`} noun="row"
        pickers={[{ key: 'sheet', label: 'Sheet', of: r => r.sheet }]}
        select={isNew && canEdit ? { ids: sel, onChange: setSel } : undefined}
        barExtra={barExtra} defaultSort={{ key: 'sheet', dir: 1 }}
        searchPlaceholder="Search party, article, colour, lot, challan, order…"
        searchFields={r => [r.sheet, r.party, r.subParty, r.salesPerson, r.article, r.color, r.labNo, r.lotNo, r.challanNo, r.orderNumber]}
        onRefresh={load} toast={toast}
        legend={<>Checks are warnings only — you can still approve · red = this challan + lot is already an order · Approve makes the order with the next order number · Reject sends the row back to the unit with your reason (they see it on their sheet) · Reject on an edit request keeps the order&apos;s values</>}
        emptyText={loaded ? 'Nothing waiting.' : 'Loading…'} />
      {reject && <RejectModal row={reject} busy={!!busy[reject.id]} onClose={() => setReject(null)} onSend={sendReject} />}
    </>
  )
}

function RejectModal({ row, busy, onClose, onSend }: { row: any; busy: boolean; onClose: () => void; onSend: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  const isEdit = row.status === 'edit-request'
  return (
    <div className="modal-overlay" onClick={() => !busy && onClose()}>
      <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">{isEdit ? 'Reject change' : 'Reject row'}</span><button className="small" onClick={onClose}>✕</button></div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 12.5, lineHeight: 1.55 }}>
          <b>{row.sheet}</b> · row {row.rowIndex + 1}{isEdit ? <> · order <b>{row.orderNumber}</b></> : ''}<br />
          {[row.subParty || row.party, row.article, row.color, row.lotNo].filter(Boolean).join(' · ')}
          {isEdit && row.changes?.length > 0 && <div style={{ marginTop: 6, color: '#92400E' }}>The order keeps {row.changes.map((c: any) => `${c.label} ${c.from || '—'}`).join(', ')} — the sheet row goes back to it.</div>}
        </div>
        <div className="form-group" style={{ marginBottom: 12 }}><label>Reason * <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>(the unit sees this on its sheet)</span></label>
          <textarea rows={3} autoFocus value={reason} onChange={e => setReason(e.target.value)}
            placeholder={isEdit ? 'e.g. Batch already dyed — width can’t change now' : 'e.g. Lab No is wrong — use the approved one'} /></div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="danger" disabled={!reason.trim() || busy} onClick={() => onSend(reason.trim())} style={{ flex: 1 }}>{busy ? 'Saving…' : isEdit ? 'Reject change' : 'Reject row'}</button>
          <button onClick={onClose} style={{ flex: 1 }}>Cancel</button>
        </div>
      </div>
    </div>
  )
}
