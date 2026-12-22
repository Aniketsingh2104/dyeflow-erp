'use client'
// Greige Recheck — rechecks a supervisor asked for on an order (tick "Greige recheck"
// on the supervisor page). Greige answers here: OK opens the order's route box,
// Fail keeps it blocked until it is marked OK. This is the only greige recheck.
import React, { useCallback, useEffect, useState } from 'react'
import RecordGrid, { RGCol, rgBtn } from '@/components/RecordGrid'
import { RemarkModal } from '@/components/greige/GreigeShared'
import { usePageEdit } from '@/components/PageGuard'
import { useAutoRefresh } from '@/components/useAutoRefresh'

const DAY = 86400000
const p2 = (n: number) => String(n).padStart(2, '0')
const fmt = (d: any) => { if (!d) return ''; const x = new Date(d); return `${p2(x.getDate())}/${p2(x.getMonth() + 1)} ${p2(x.getHours())}:${p2(x.getMinutes())}` }
const waitDays = (r: any) => Math.floor((Date.now() - new Date(r.asked_at).getTime()) / DAY)
const waitText = (r: any) => { const h = Math.floor((Date.now() - new Date(r.asked_at).getTime()) / 3600000); return h < 1 ? 'just now' : h < 24 ? `${h} h` : `${Math.floor(h / 24)} day${h >= 48 ? 's' : ''}` }

export default function GreigeRecheckPage() {
  const { canEdit } = usePageEdit()
  const [rows, setRows] = useState<any[]>([])
  const [setup, setSetup] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [tab, setTab] = useState('waiting')
  const [ask, setAsk] = useState<{ row: any; result: 'ok' | 'fail' } | null>(null)
  const [toast, setToast] = useState('')
  const first = React.useRef(true)

  const load = useCallback(async () => {
    const res = await fetch('/api/rechecks?kind=greige', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (!res?.ok) return
    const list: any[] = res.data || []
    // waiting first (oldest on top), then failed, then answered (newest on top)
    const rank = (r: any) => r.status === 'open' ? 0 : r.status === 'fail' ? 1 : 2
    list.sort((x, y) => rank(x) - rank(y) || (rank(x) < 2 ? 1 : -1) * (new Date(x.asked_at).getTime() - new Date(y.asked_at).getTime()))
    setRows(list); setSetup(res.setup || ''); setLoaded(true)
    if (first.current) { first.current = false
      // opened from a link with ?q=… (Lot Details) → the grid shows All with the search filled
      if (!new URLSearchParams(window.location.search).get('q')) setTab(list.some(r => r.status === 'open') ? 'waiting' : list.some(r => r.status === 'fail') ? 'failed' : 'answered') }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())

  const answer = async (remark: string) => {
    if (!ask) return false
    const res = await fetch('/api/rechecks', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'answer', id: ask.row.id, result: ask.result, remark }) }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return false }
    setToast(`${ask.row.order_number}: Greige ${ask.result === 'ok' ? 'OK' : 'FAIL'} saved`); setTimeout(() => setToast(''), 3000)
    load(); return true
  }

  const n = (s: string) => rows.filter(r => r.status === s).length
  const waiting = rows.filter(r => r.status === 'open')
  const oldest = waiting.length ? Math.max(...waiting.map(waitDays)) : null
  const week = rows.filter(r => r.status === 'done' && Date.now() - new Date(r.answered_at || r.asked_at).getTime() < 7 * DAY).length
  const nil = <span className="ord-nil">—</span>

  const cols: RGCol[] = [
    { key: 'asked', label: 'Asked', width: 96, sort: r => r.asked_at, text: r => fmt(r.asked_at),
      render: r => <span title={r.asked_by ? 'by ' + r.asked_by : ''}>{fmt(r.asked_at)}</span> },
    { key: 'order', label: 'Order', width: 104, pin: true, sort: r => r.order_number, text: r => r.order_number || '',
      render: r => <b style={{ color: 'var(--accent)' }}>{r.order_number || '-'}</b> },
    { key: 'status', label: 'Status', width: 132, noFilter: true, sort: r => r.status === 'open' ? -(Date.now() - new Date(r.asked_at).getTime()) : r.status === 'fail' ? 1 : 2,
      title: 'Waiting shows how long the supervisor has been waiting · amber after 1 day, red after 2 days',
      render: r => { const by = r.answered_by ? 'by ' + r.answered_by : ''
        if (r.status === 'done') return <span className="spl-stg ok" title={by}>OK {fmt(r.answered_at)}</span>
        if (r.status === 'fail') return <span className="spl-stg bad" title={by}>Fail {fmt(r.answered_at)}</span>
        const d = waitDays(r); return <span className={`spl-stg ${d >= 2 ? 'bad' : d >= 1 ? 'wait' : 'grey'}`}>Waiting {waitText(r)}</span> } },
    { key: 'sup', label: 'Supervisor', width: 118, sort: r => r.supervisor_name || '', text: r => r.supervisor_name || '', render: r => r.supervisor_name || nil },
    { key: 'party', label: 'Party', width: 180, sort: r => r.party || '', text: r => r.party || '', render: r => r.party || nil },
    { key: 'article', label: 'Article', width: 140, sort: r => r.article || '', text: r => r.article || '', render: r => r.article || nil },
    { key: 'color', label: 'Colour', width: 112, sort: r => r.color || '', text: r => r.color || '', render: r => <b>{r.color || '-'}</b> },
    { key: 'lot', label: 'Lot no.', width: 112, sort: r => r.lot_no || '', text: r => r.lot_no || '',
      render: r => r.lot_no ? <a href={`/greige/lots?q=${encodeURIComponent(r.lot_no)}`} style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }} title="Open this lot on Lot Details">{r.lot_no}</a> : nil },
    { key: 'challan', label: 'Challan', width: 112, text: r => r.challan_no || '', render: r => r.challan_no || nil },
    { key: 'kg', label: 'Kg', width: 70, num: true, sort: r => Number(r.qty_kg) || 0, text: r => String(r.qty_kg ?? ''), render: r => r.qty_kg ?? nil },
    { key: 'taka', label: 'Taka', width: 58, num: true, sort: r => Number(r.no_of_taka) || 0, text: r => String(r.no_of_taka ?? ''), render: r => r.no_of_taka ?? nil },
    { key: 'why', label: 'Why (supervisor)', width: 200, text: r => r.reason || '', render: r => <span title={r.reason || ''}>{r.reason || '-'}</span> },
    { key: 'result', label: 'Greige remark', width: 190, text: r => r.result || '', render: r => r.result ? <span title={r.result}>{r.result}</span> : nil },
    { key: 'act', label: 'Answer', width: 150, noFilter: true,
      render: r => !canEdit ? null : r.status === 'open' ? <span style={{ display: 'flex', gap: 6 }}>
          <button className="edit-only" style={rgBtn('green')} onClick={() => setAsk({ row: r, result: 'ok' })}>✓ OK</button>
          <button className="edit-only" style={rgBtn('red')} onClick={() => setAsk({ row: r, result: 'fail' })}>✗ Fail</button></span>
        : r.status === 'fail' ? <button className="edit-only" style={rgBtn('green')} onClick={() => setAsk({ row: r, result: 'ok' })}>✓ Now OK</button> : null },
  ]

  const exportExcel = async (list: any[]) => {
    const XLSX = await import('xlsx')
    const ws = XLSX.utils.json_to_sheet(list.map(r => ({ Asked: fmt(r.asked_at), 'Asked by': r.asked_by || '', Order: r.order_number, Supervisor: r.supervisor_name || '', Party: r.party || '',
      Article: r.article || '', Colour: r.color || '', 'Lot no.': r.lot_no || '', Challan: r.challan_no || '', Kg: r.qty_kg ?? '', Taka: r.no_of_taka ?? '', Why: r.reason || '',
      Status: r.status === 'done' ? 'OK' : r.status === 'fail' ? 'Fail' : 'Waiting', 'Greige remark': r.result || '', Answered: fmt(r.answered_at), 'Answered by': r.answered_by || '' })))
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Greige recheck'); XLSX.writeFile(wb, 'greige-recheck.xlsx')
  }
  const tabs = [
    { key: 'waiting', label: 'Waiting', match: (r: any) => r.status === 'open', dot: n('open') > 0 },
    { key: 'failed', label: 'Failed', match: (r: any) => r.status === 'fail', dot: n('fail') > 0 },
    { key: 'answered', label: 'Answered OK', match: (r: any) => r.status === 'done' },
    { key: 'all', label: 'All', match: () => true },
  ]
  const cur = tabs.find(t => t.key === tab) || tabs[0]

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      {setup && <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>{setup}</div>}
      <RecordGrid code="GR" color="#0F766E" title="Greige Recheck"
        subtitle="A supervisor ticked Greige recheck on an order · answer OK or Fail here"
        kpis={[{ label: 'Waiting', value: n('open'), color: n('open') ? '#B45309' : undefined },
          { label: 'Failed — order blocked', value: n('fail'), color: n('fail') ? '#B91C1C' : undefined },
          { label: 'Oldest waiting', value: oldest === null ? '—' : oldest < 1 ? 'today' : `${oldest} day${oldest > 1 ? 's' : ''}`, color: oldest !== null && oldest >= 2 ? '#B91C1C' : oldest ? '#B45309' : undefined },
          { label: 'Answered OK · 7 days', value: week, color: '#15803D' }]}
        tabs={tabs} defaultTab="waiting" tab={tab} onTab={setTab}
        rows={rows} columns={cols} idOf={r => r.id} prefPage="greige-recheck" noun="recheck"
        pickers={[{ key: 'sup', label: 'Supervisor', of: (r: any) => r.supervisor_name }, { key: 'party', label: 'Party', of: (r: any) => r.party }]}
        barExtra={<button className="ord-btn" onClick={() => exportExcel(rows.filter(cur.match))}>⬇ Excel</button>}
        searchPlaceholder="Search order, party, article, colour, lot, challan, reason…"
        searchFields={r => [r.order_number, r.party, r.article, r.color, r.lot_no, r.challan_no, r.supervisor_name, r.reason, r.result, r.asked_by]}
        onRefresh={load} toast={toast}
        legend={<>✓ OK = the order&apos;s route box opens · ✗ Fail = the route box stays blocked until this is marked OK (the supervisor sees your remark) · Waiting turns amber after 1 day, red after 2 days</>}
        emptyText={loaded ? (tab === 'waiting' ? 'No recheck waiting for Greige.' : tab === 'failed' ? 'No failed recheck.' : 'No rechecks here.') : 'Loading…'} />
      {ask && <RemarkModal title={`${ask.result === 'ok' ? 'Greige OK' : 'Greige FAIL'} — ${ask.row.order_number}`}
        info={<>{[ask.row.party, ask.row.color, `Lot ${ask.row.lot_no || '-'}`, `${ask.row.qty_kg ?? '-'} kg`].filter(Boolean).join(' · ')}<div style={{ marginTop: 4 }}>Supervisor&apos;s reason: <b>{ask.row.reason || '-'}</b></div></>}
        label={ask.result === 'fail' ? 'What is wrong? (the supervisor sees this)' : 'Result remark (the supervisor sees this)'} okText="Save"
        note={ask.result === 'ok' ? 'The order\'s route box opens.' : 'The order\'s route box stays blocked until this is marked OK.'}
        onClose={() => setAsk(null)} onSave={answer} />}
    </div>
  )
}
