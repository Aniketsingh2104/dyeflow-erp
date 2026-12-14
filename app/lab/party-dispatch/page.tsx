'use client'
// Lab → 🚚 Dispatch to Party: every lab dip parcel the unit sent on to the party —
// date, party, requests, how, courier, docket, cards, contact, remark, slip photo,
// who entered it — and the lab dips still WAITING to go to the party.
// A unit login sees its own (Data access).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { RequestLink } from '../_panel'
import { LabRefresh, ScopeTag } from '../_shared'
import PartyDispatchModal from '../_partyDispatch'
import LabHelp from '../_help'
import { imageUrl } from '@/lib/imageCompress'

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const when = (v: any) => v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'
const days = (v: any) => v ? Math.floor((Date.now() - new Date(v).getTime()) / 86400000) : null

export default function PartyDispatchPage() {
  const [tab, setTab] = useState<'waiting' | 'sent'>('waiting')
  const [from, setFrom] = useState(ymd(new Date(Date.now() - 60 * 86400000)))
  const [to, setTo] = useState('')
  const [q, setQ] = useState('')
  const [unit, setUnit] = useState('')
  const [d, setD] = useState<any>(null)
  const [err, setErr] = useState('')
  const [modal, setModal] = useState<any>(null)
  const [toast, setToast] = useState('')
  const load = useCallback(() => fetch(`/api/lab?type=party_dispatches&from=${from}${to ? `&to=${to}` : ''}`, { cache: 'no-store' }).then(r => r.json())
    .then(j => { if (j.ok) { setD(j); setErr('') } else setErr(j.error || 'Could not load') }).catch(() => setErr('Network error')), [from, to])
  useEffect(() => { load() }, [load])
  const s = q.trim().toLowerCase()
  const hit = (vals: any[]) => !s || vals.some(v => String(v ?? '').toLowerCase().includes(s))
  const units = useMemo(() => [...new Set([...(d?.waiting || []).map((w: any) => w.unit), ...(d?.parcels || []).map((p: any) => p.unit)].filter(Boolean))].sort() as string[], [d])
  const waiting = (d?.waiting || []).filter((w: any) => (!unit || w.unit === unit) && hit([w.id, w.party, w.shade, w.labNo, w.to, w.branch]))
  const parcels = (d?.parcels || []).filter((p: any) => (!unit || String(p.unit || '').split(', ').includes(unit))
    && hit([p.id, p.party, p.courier, p.docket_no, p.contact_person, p.remark, p.created_by, ...p.requests.flatMap((r: any) => [r.id, r.shade, r.labNo])]))
  const excel = async () => {
    const XLSX = await import('xlsx')
    const rows = parcels.flatMap((p: any) => p.requests.map((r: any) => ({ 'Dispatch No': p.id, 'Date': when(p.dispatched_at), 'Party': p.party, 'Unit': p.unit, 'Branch': p.branch, 'Request': r.id, 'Shade': r.shade, 'Quality': r.quality,
      'Lab No': r.labNo, 'Sent by': p.mode, 'Courier / transport': p.courier || '', 'Docket / LR / AWB': p.docket_no || '', 'Cards': p.cards ?? '', 'Contact person': p.contact_person || '', 'Remark': p.remark || '',
      'Entered by': p.created_by || '', 'Decision': r.decision || '' })))
    if (!rows.length) return
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Dispatch to Party')
    XLSX.writeFile(wb, `Lab_Dispatch_to_Party_${ymd(new Date()).replace(/-/g, '')}.xlsx`)
  }
  const inp: React.CSSProperties = { padding: '6px 9px', fontSize: 12, border: '1px solid var(--border-medium)', borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-primary)', width: 'auto' }
  const th: React.CSSProperties = { padding: '8px 10px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', borderBottom: '1px solid var(--border-light)', whiteSpace: 'nowrap', background: 'var(--bg-secondary)', position: 'sticky', top: 0 }
  const td: React.CSSProperties = { padding: '8px 10px', fontSize: 12, borderBottom: '1px solid var(--border-light)', verticalAlign: 'top' }
  const tabBtn = (k: 'waiting' | 'sent', label: string) => <button className={tab === k ? 'small primary' : 'small'} onClick={() => setTab(k)}>{label}</button>

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <ScopeTag />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
        <div style={{ fontSize: 20, fontWeight: 800 }}>🚚 Dispatch to Party</div>
        <span style={{ marginLeft: 'auto' }}><LabHelp page="party-dispatch" /></span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>Lab dips the unit sent on to the party, with all courier details — and the ones still waiting to go.</div>
      {toast && <div style={{ background: 'var(--success-light)', color: 'var(--success)', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontWeight: 600, fontSize: 13 }}>{toast}</div>}
      {err && <div style={{ color: '#991B1B', fontWeight: 600, marginBottom: 8 }}>⚠ {err}</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        {tabBtn('waiting', `Waiting to dispatch (${(d?.waiting || []).length})`)}
        {tabBtn('sent', `Dispatched (${(d?.parcels || []).length})`)}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search party, request, shade, courier, docket…" style={{ ...inp, width: 260 }} />
        <select value={unit} onChange={e => setUnit(e.target.value)} style={inp}><option value="">All Units</option>{units.map(u => <option key={u} value={u}>{u}</option>)}</select>
        {tab === 'sent' && <>
          <span style={{ fontSize: 11 }}>Dispatched from</span><input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} style={inp} />
          <span style={{ fontSize: 11 }}>to</span><input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} style={inp} />
          <button className="small" style={{ marginLeft: 'auto' }} disabled={!parcels.length} onClick={excel}>⬇ Excel</button>
        </>}
      </div>
      <LabRefresh load={load} />
      <div className="lab-table-wrap" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        {!d ? <div style={{ padding: 30, color: 'var(--text-tertiary)' }}>Loading…</div> : tab === 'waiting' ? (
          waiting.length === 0 ? <div style={{ padding: 40, textAlign: 'center', color: 'var(--success)', fontWeight: 600 }}>✓ No lab dip is waiting to go to a party.</div> :
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 900 }}>
            <thead><tr>{['Request', 'Party', 'Unit', 'Shade', 'Lab No', 'Sent by Lab', 'Received at branch', 'Waiting', ''].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{waiting.map((w: any) => { const n = days(w.received || w.sent); return <tr key={w.id}>
              <td style={td}><RequestLink id={w.id} /></td><td style={{ ...td, fontWeight: 600 }}>{w.party}</td><td style={td}>{w.unit}</td><td style={td}>{w.shade}</td><td style={td}>{w.labNo || '-'}</td>
              <td style={td}>{when(w.sent)}{w.to ? <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>to {w.to}{w.branch ? ` · ${w.branch}` : ''}</div> : null}</td>
              <td style={td}>{w.received ? when(w.received) : <span style={{ color: '#B45309' }}>not confirmed</span>}</td>
              <td style={{ ...td, fontWeight: 700, color: (n ?? 0) >= 2 ? '#B91C1C' : 'var(--text-primary)' }}>{n === null ? '-' : `${n} day${n === 1 ? '' : 's'}`}</td>
              <td style={td}><button className="xs primary" style={{ background: '#1D4ED8', borderColor: '#1D4ED8' }} onClick={() => setModal({ id: w.id, party: w.party, shade: w.shade })}>🚚 Dispatch</button></td>
            </tr> })}</tbody>
          </table>
        ) : (
          parcels.length === 0 ? <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-tertiary)' }}>No dispatch to a party in these dates.</div> :
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1250 }}>
            <thead><tr>{['Dispatch', 'Date', 'Party', 'Unit · Branch', 'Lab dips', 'Sent by', 'Courier / transport', 'Docket / LR / AWB', 'Cards', 'Contact', 'Remark', 'Slip', 'Entered by'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{parcels.map((p: any) => <tr key={p.id}>
              <td style={{ ...td, fontWeight: 800, color: '#1D4ED8' }}>{p.id}</td>
              <td style={{ ...td, whiteSpace: 'nowrap' }}>{when(p.dispatched_at)}</td>
              <td style={{ ...td, fontWeight: 600 }}>{p.party}</td>
              <td style={td}>{[p.unit, p.branch].filter(Boolean).join(' · ') || '-'}</td>
              <td style={td}>{p.requests.map((r: any) => <div key={r.id} style={{ whiteSpace: 'nowrap' }}><RequestLink id={r.id} /> {r.shade}{r.labNo ? ` · ${r.labNo}` : ''}{r.decision ? <b style={{ color: r.decision === 'approved' ? '#15803D' : '#B91C1C' }}> · {r.decision}</b> : null}</div>)}</td>
              <td style={td}>{p.mode}</td><td style={td}>{p.courier || '-'}</td><td style={{ ...td, fontWeight: 700 }}>{p.docket_no || '-'}</td>
              <td style={td}>{p.cards ?? '-'}</td><td style={td}>{p.contact_person || '-'}</td><td style={{ ...td, maxWidth: 200 }}>{p.remark || '-'}</td>
              <td style={td}>{p.slip_image ? <a href={imageUrl(p.slip_image)} target="_blank" rel="noreferrer"><img src={imageUrl(p.slip_image)} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 4 }} /></a> : '-'}</td>
              <td style={td}>{p.created_by || '-'}</td>
            </tr>)}</tbody>
          </table>
        )}
      </div>
      {modal && <PartyDispatchModal request={modal} onClose={() => setModal(null)}
        onSaved={res => { setModal(null); setToast(`✓ ${res.id}: ${res.ids.join(', ')} dispatched to the party`); setTimeout(() => setToast(''), 4000); load() }} />}
    </div>
  )
}
