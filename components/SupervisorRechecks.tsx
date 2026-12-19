'use client'
// "Asked by supervisor" — rechecks a supervisor asked for from the supervisor
// page (tick Lab recheck / Greige recheck). Shown on Lab → InHouse Recheck
// (kind="lab") and Greige → Greige Recheck (kind="greige"); answered here.
import React, { useCallback, useEffect, useState } from 'react'
import { usePageEdit } from '@/components/PageGuard'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import { rgBtn } from '@/components/RecordGrid'

const fmt = (d: any) => {
  if (!d) return '-'
  const x = new Date(d); const p = (n: number) => String(n).padStart(2, '0')
  return `${p(x.getDate())}/${p(x.getMonth() + 1)} ${p(x.getHours())}:${p(x.getMinutes())}`
}
const DAY = 86400000

export default function SupervisorRechecks({ kind }: { kind: 'lab' | 'greige' }) {
  const { canEdit } = usePageEdit()
  const [rows, setRows] = useState<any[]>([])
  const [setup, setSetup] = useState('')
  const [ask, setAsk] = useState<{ row: any; result: 'done' | 'ok' | 'fail' } | null>(null)
  const [remark, setRemark] = useState('')
  const [saving, setSaving] = useState(false)
  const [showOld, setShowOld] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch(`/api/rechecks?kind=${kind}`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({ ok: false }))
    if (res.ok) { setRows(res.data || []); setSetup(res.setup || '') }
  }, [kind])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())

  const send = async () => {
    if (!ask) return
    if (!remark.trim()) { alert('Write a remark.'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/rechecks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'answer', id: ask.row.id, result: ask.result, remark: remark.trim() }) }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return }
      setAsk(null); setRemark(''); load()
    } finally { setSaving(false) }
  }

  const waiting = rows.filter(r => r.status === 'open' || r.status === 'fail')
  // answered ones stay a week (older ones under "show older")
  const answered = rows.filter(r => r.status === 'done' && (showOld || Date.now() - new Date(r.answered_at || r.asked_at).getTime() < 7 * DAY))
  const olderCount = rows.filter(r => r.status === 'done').length - rows.filter(r => r.status === 'done' && Date.now() - new Date(r.answered_at || r.asked_at).getTime() < 7 * DAY).length
  const list = [...waiting].reverse().concat(answered)      // waiting: oldest first
  const lab = kind === 'lab'
  const heads = lab ? ['Asked', 'Order', 'Supervisor', 'Party', 'Article', 'Colour', 'Lab no.', 'Linked request', 'Kg', 'Why', 'Answer']
                    : ['Asked', 'Order', 'Supervisor', 'Party', 'Article', 'Colour', 'Lot no.', 'Challan', 'Kg', 'Taka', 'Why', 'Answer']
  const td: React.CSSProperties = { padding: '9px 12px', fontSize: 12, color: 'var(--text-primary)', verticalAlign: 'middle' }
  const openWord = ask?.result === 'done' ? 'Recheck done' : ask?.result === 'ok' ? 'Greige OK' : 'Greige FAIL'

  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 6 }}>
        <div style={{ fontSize: 13, fontWeight: 700 }}>Asked by supervisor</div>
        <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
          {waiting.length ? `${waiting.length} waiting for ${lab ? 'the Lab' : 'Greige'}` : 'nothing waiting'} · a supervisor ticked {lab ? 'Lab recheck' : 'Greige recheck'} on the order
        </span>
        {olderCount > 0 && <button className="ord-btn" style={{ marginLeft: 'auto' }} onClick={() => setShowOld(v => !v)}>{showOld ? 'Hide older' : `Show older (${olderCount})`}</button>}
      </div>
      {setup && <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>{setup}</div>}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        {list.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 18, color: 'var(--text-tertiary)', fontSize: 13 }}>No recheck asked by a supervisor.</div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 900 }}>
            <thead style={{ background: 'var(--bg-secondary)' }}>
              <tr>{heads.map(h => <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)',
                textTransform: 'uppercase', letterSpacing: '0.05em', borderBottom: '1px solid var(--border-light)', whiteSpace: 'nowrap' }}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {list.map((r, i) => (
                <tr key={r.id} style={{ background: i % 2 ? 'var(--bg-secondary)' : 'var(--bg-primary)', borderBottom: '1px solid var(--border-light)' }}>
                  <td style={{ ...td, fontSize: 11, color: 'var(--text-tertiary)', whiteSpace: 'nowrap' }} title={r.asked_by ? 'by ' + r.asked_by : ''}>{fmt(r.asked_at)}</td>
                  <td style={td}><b style={{ color: 'var(--accent)' }}>{r.order_number || '-'}</b></td>
                  <td style={td}>{r.supervisor_name || '-'}</td>
                  <td style={td}>{r.party || '-'}</td>
                  <td style={td}>{r.article || '-'}</td>
                  <td style={td}><b>{r.color || '-'}</b></td>
                  {lab ? <>
                    <td style={td}>{r.lab_no || '-'}</td>
                    <td style={td}>{r.lab_request_id ? <span style={{ color: 'var(--purple, #7C3AED)', fontWeight: 600 }}>{r.lab_request_id}</span>
                      : <span className="ord-tiny">no Lab request with this number</span>}</td>
                    <td style={td}>{r.qty_kg ?? '-'}</td>
                  </> : <>
                    <td style={td}>{r.lot_no || '-'}</td>
                    <td style={td}>{r.challan_no || '-'}</td>
                    <td style={td}>{r.qty_kg ?? '-'}</td>
                    <td style={td}>{r.no_of_taka ?? '-'}</td>
                  </>}
                  <td style={td}>{r.reason || '-'}</td>
                  <td style={td}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      {r.status === 'done' && <><span className="spl-stg ok">{lab ? 'Done' : 'OK'} {fmt(r.answered_at)}</span><span className="ord-tiny" title={r.answered_by ? 'by ' + r.answered_by : ''}>{r.result}</span></>}
                      {r.status === 'fail' && <><span className="spl-stg bad">Fail {fmt(r.answered_at)}</span><span className="ord-tiny">{r.result}</span></>}
                      {canEdit && r.status === 'open' && lab && <button className="edit-only" style={rgBtn('green')} onClick={() => { setRemark(''); setAsk({ row: r, result: 'done' }) }}>✓ Recheck done</button>}
                      {canEdit && r.status === 'open' && !lab && <>
                        <button className="edit-only" style={rgBtn('green')} onClick={() => { setRemark(''); setAsk({ row: r, result: 'ok' }) }}>✓ OK</button>
                        <button className="edit-only" style={rgBtn('red')} onClick={() => { setRemark(''); setAsk({ row: r, result: 'fail' }) }}>✗ Fail</button>
                      </>}
                      {canEdit && r.status === 'fail' && <button className="edit-only" style={rgBtn('green')} onClick={() => { setRemark(''); setAsk({ row: r, result: 'ok' }) }}>✓ Now OK</button>}
                      {r.status === 'open' && !canEdit && <span className="spl-stg wait">Waiting</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {ask && (
        <div className="modal-overlay" onClick={() => !saving && setAsk(null)}>
          <div className="modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">{openWord} — {ask.row.order_number}</span>
              <button className="small" onClick={() => setAsk(null)}>✕</button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
              {[ask.row.party, ask.row.color, lab ? `Lab no. ${ask.row.lab_no || '-'}` : `Lot ${ask.row.lot_no || '-'}`, `${ask.row.qty_kg ?? '-'} kg`].filter(Boolean).join(' · ')}
              <div style={{ marginTop: 4 }}>Supervisor's reason: <b>{ask.row.reason || '-'}</b></div>
            </div>
            <div className="form-group" style={{ marginBottom: 12 }}>
              <label>{ask.result === 'fail' ? 'What is wrong? (the supervisor sees this)' : 'Result remark (the supervisor sees this)'}</label>
              <textarea autoFocus rows={3} value={remark} onChange={e => setRemark(e.target.value)} style={{ width: '100%' }} />
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 10 }}>
              {ask.result === 'done' ? 'Lab receive is ticked on the order and its route box opens.'
                : ask.result === 'ok' ? 'The order\'s route box opens.' : 'The order\'s route box stays blocked until this is marked OK.'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="primary" onClick={send} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
              <button onClick={() => setAsk(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
