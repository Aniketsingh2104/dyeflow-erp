'use client'
// Greige → New Entry: the entry form and today's entries (the full list is
// on Greige Register).
import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import { usePageEdit } from '@/components/PageGuard'
import { greigeApi, EntryForm, StepCell, fmtDT } from '@/components/greige/GreigeShared'

export default function GreigeEntryPage() {
  const { canEdit } = usePageEdit()
  const [entries, setEntries] = useState<any[]>([])
  const [hours, setHours] = useState({ lot: 6, erp: 24, sikka: 24 })
  const [setup, setSetup] = useState('')
  const [toast, setToast] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(t) }, [])
  const load = useCallback(async () => {
    const r = await greigeApi()
    if (r.ok) { setEntries(r.data || []); if (r.hours) setHours(r.hours); setSetup(r.setup || '') }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())
  const today = new Date().toDateString()
  const todays = entries.filter(e => new Date(e.created_at).toDateString() === today)
  const th = (h: string) => <th key={h}>{h}</th>
  return (
    <div className="content" style={{ padding: '12px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12 }}>
        <div style={{ width: 42, height: 42, borderRadius: 10, background: '#7C5C2E', color: '#fff', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>G</div>
        <div><div style={{ fontSize: 19, fontWeight: 800 }}>Greige Entry</div>
          <div className="ord-tiny" style={{ fontSize: 12 }}>Lot no. within <b>{hours.lot} h</b> · ERP entry {hours.erp} h · Sikka {hours.sikka} h — Sundays and holidays not counted</div></div>
        {canEdit && <button className={'edit-only ' + (showForm ? '' : 'primary')} style={{ marginLeft: 'auto' }} onClick={() => setShowForm(v => !v)}>{showForm ? '✕ Close' : '+ Add new entry'}</button>}
        <Link href="/greige/register" style={canEdit ? undefined : { marginLeft: 'auto' }}><button className="ord-btn">Greige Register →</button></Link>
      </div>
      {setup && <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600, marginBottom: 10 }}>{setup}</div>}
      {toast && <div style={{ background: 'var(--success-light)', color: 'var(--success)', border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px', marginBottom: 10, fontSize: 13, fontWeight: 600 }}>{toast}</div>}
      {canEdit && showForm && <EntryForm inline hours={hours} onSaved={() => { setToast(`✓ Entry saved — add its lot no. within ${hours.lot} h on Greige Register`); setTimeout(() => setToast(''), 4000); load() }} />}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, margin: '4px 0 6px' }}>
        <div style={{ fontSize: 13, fontWeight: 700 }}>Today's entries ({todays.length})</div>
        <span style={{ marginLeft: 'auto' }}><RefreshStamp /></span>
      </div>
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        {todays.length === 0 ? <div style={{ textAlign: 'center', padding: 36, color: 'var(--text-tertiary)', fontSize: 13 }}>No entries today yet.</div> : (
          <table className="ord-grid mc-grid" style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
            <thead><tr className="h">{['Entered', 'Challan', 'Party', 'Taka', 'Kg', 'Mtr', 'Lot no.', `Lot · ${hours.lot}h`, `ERP · ${hours.erp}h`, `Sikka · ${hours.sikka}h`].map(th)}</tr></thead>
            <tbody>{todays.map((e, i) => (
              <tr key={e.id} className={i % 2 ? 'odd' : ''}>
                <td>{fmtDT(e.created_at)}</td>
                <td><b style={{ color: 'var(--accent)' }}>{e.challan_no}</b></td>
                <td>{e.party}</td>
                <td className="num">{e.no_of_taka}</td>
                <td className="num">{e.kg ?? '—'}</td>
                <td className="num">{e.qty ?? '—'}</td>
                <td>{(e.lots || []).map((l: any) => l.lot_number).join(', ') || <span className="ord-nil">—</span>}</td>
                <td><StepCell doneAt={e.lot_done_at} doneBy={e.lot_done_by} due={e.lot_due} now={now} /></td>
                <td><StepCell doneAt={e.erp_done_at} doneBy={e.erp_done_by} due={e.erp_due} now={now} /></td>
                <td><StepCell doneAt={e.sikka_done_at} doneBy={e.sikka_done_by} due={e.sikka_due} now={now} /></td>
              </tr>))}</tbody>
          </table>)}
      </div>
    </div>
  )
}
