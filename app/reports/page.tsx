'use client'
// Reports — what happened in a period (India dates), worked out on the server
// (GET /api/reports/period, lib/periodReport.ts):
//   Orders received   the order's created date (cancelled orders not counted)
//   Steps done        a process step marked ✓ Done on that day, with the batch's kg
//   Dispatched        the batch's Dispatch step marked done
//   Faulty / FOB      the day the record was raised
// "now" columns (By supervisor, By party) are today's position, not the period's.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import RecordGrid, { RGCol } from '@/components/RecordGrid'
import { todayIST } from '@/lib/istDate'
import { periodOf, whatsappText } from '@/lib/periodReport'

const kgf = (v: number) => (Math.round((v || 0) * 10) / 10).toLocaleString('en-IN')
const dmy = (ymd: string) => ymd ? ymd.split('-').reverse().join('/') : ''
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const dayName = (ymd: string) => DAYS[new Date(ymd + 'T00:00:00Z').getUTCDay()]
const PERIODS: [string, string][] = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['lastmonth', 'Last month']]
const nil = <span className="ord-nil">·</span>

export default function ReportsPage() {
  const today = todayIST()
  const [pkey, setPkey] = useState('month')
  const [range, setRange] = useState(() => periodOf('month', today))
  const [rep, setRep] = useState<any>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState('day')
  const [wa, setWa] = useState(false)
  const [copied, setCopied] = useState(false)
  // a link can open a ready-made period: /reports?period=today (Dashboard → Daily summary)
  useEffect(() => { try { const k = new URLSearchParams(window.location.search).get('period'); if (k && PERIODS.some(p => p[0] === k)) { setPkey(k); setRange(periodOf(k, todayIST())) } } catch {} }, [])

  const load = useCallback(async () => {
    if (!range.from || !range.to || range.from > range.to) { setErr('Pick a From date that is not after the To date.'); return }
    setLoading(true)
    const res = await fetch(`/api/reports/period?from=${range.from}&to=${range.to}`, { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    setLoading(false)
    if (!res?.ok) { setErr(res?.error || 'Could not load — try again'); return }
    setErr(''); setRep(res.report)
  }, [range])
  useEffect(() => { load() }, [load])

  const pick = (k: string) => { setPkey(k); setRange(periodOf(k, today)) }
  const custom = (side: 'from' | 'to', v: string) => { setPkey('custom'); setRange(r => ({ ...r, [side]: v })) }

  const n = (v: number, color?: string) => v ? <span style={{ fontWeight: 700, color }}>{v.toLocaleString('en-IN')}</span> : nil
  const kg = (v: number, color?: string) => v ? <span style={{ color }}>{kgf(v)}</span> : nil
  // the columns every breakdown shares
  const flow = (o: { orders?: boolean } = {}): RGCol[] => [
    ...(o.orders === false ? [] : [
      { key: 'orders', label: 'Orders received', width: 118, num: true, sort: (r: any) => r.orders, text: (r: any) => String(r.orders), render: (r: any) => n(r.orders) },
      { key: 'ordersKg', label: 'Kg received', width: 108, num: true, sort: (r: any) => r.ordersKg, text: (r: any) => String(r.ordersKg), render: (r: any) => kg(r.ordersKg) },
    ] as RGCol[]),
    { key: 'steps', label: 'Steps done', width: 96, num: true, sort: r => r.steps, text: r => String(r.steps), title: 'process steps marked ✓ Done', render: r => n(r.steps, '#047857') },
    { key: 'stepsKg', label: 'Kg processed', width: 108, num: true, sort: r => r.stepsKg, text: r => String(r.stepsKg), title: 'kg of the batches whose step was marked done', render: r => kg(r.stepsKg) },
    { key: 'dispatched', label: 'Dispatched', width: 96, num: true, sort: r => r.dispatched, text: r => String(r.dispatched), title: 'batches whose Dispatch step was marked done', render: r => n(r.dispatched, '#185FA5') },
    { key: 'dispatchedKg', label: 'Kg dispatched', width: 110, num: true, sort: r => r.dispatchedKg, text: r => String(r.dispatchedKg), render: r => kg(r.dispatchedKg) },
    { key: 'faulty', label: 'Faulty', width: 70, num: true, sort: r => r.faulty, text: r => String(r.faulty), render: r => n(r.faulty, '#B91C1C') },
    { key: 'faultyKg', label: 'Faulty kg', width: 90, num: true, sort: r => r.faultyKg, text: r => String(r.faultyKg), render: r => kg(r.faultyKg, '#B91C1C') },
    { key: 'fob', label: 'FOB', width: 60, num: true, sort: r => r.fob, text: r => String(r.fob), render: r => n(r.fob, '#B45309') },
    { key: 'fobKg', label: 'FOB kg', width: 84, num: true, sort: r => r.fobKg, text: r => String(r.fobKg), render: r => kg(r.fobKg, '#B45309') },
  ]
  const VIEWS: Record<string, { label: string; rows: any[]; id: (r: any) => string; cols: RGCol[]; search: (r: any) => any[]; noun: string; empty: string }> = useMemo(() => ({
    day: { label: 'By day', rows: rep?.byDay || [], id: r => r.day, noun: 'day', empty: 'Nothing happened in this period.', search: r => [dmy(r.day), dayName(r.day)],
      cols: [{ key: 'day', label: 'Day', width: 130, pin: true, sort: r => r.day, text: r => `${dmy(r.day)} ${dayName(r.day)}`,
        render: r => <span><b>{dmy(r.day)}</b> <span className="ord-tiny">{dayName(r.day)}</span></span> }, ...flow()] },
    process: { label: 'By process', rows: rep?.byProcess || [], id: r => r.code, noun: 'row', empty: 'No step was marked done and no faulty / FOB was raised in this period.', search: r => [r.name, r.code],
      cols: [{ key: 'name', label: 'Process', width: 170, pin: true, text: r => `${r.name} ${r.code}`,
        render: r => <div><a href={`/fms/${encodeURIComponent(r.code)}`} style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{r.name}</a> <span className="ord-tiny">{r.code}</span></div> },
        ...flow({ orders: false }).filter(c => !c.key.startsWith('dispatched')),
        { key: 'issuePct', label: 'Faulty + FOB %', width: 116, num: true, sort: r => r.issuePct ?? -1, text: r => r.issuePct == null ? '' : String(r.issuePct),
          title: 'faulty + FOB kg raised at this process ÷ kg processed here in the period',
          render: r => r.issuePct == null ? (r.faulty || r.fob ? <span className="ord-tiny">nothing processed</span> : nil)
            : <b style={{ color: r.issuePct >= 10 ? '#B91C1C' : r.issuePct > 0 ? '#B45309' : '#047857' }}>{r.issuePct}%</b> }] },
    supervisor: { label: 'By supervisor', rows: rep?.bySupervisor || [], id: r => r.name, noun: 'supervisor', empty: 'No supervisors.', search: r => [r.name],
      cols: [{ key: 'name', label: 'Supervisor', width: 170, pin: true, sort: r => r.name, text: r => r.name, render: r => <b>{r.name}</b> }, ...flow(),
        { key: 'waitingNow', label: 'Waiting now', width: 100, num: true, sort: r => r.waitingNow, text: r => String(r.waitingNow), title: 'orders today: new, assigned or on hold — not the period', render: r => n(r.waitingNow, '#B45309') },
        { key: 'runningNow', label: 'Running now', width: 100, num: true, sort: r => r.runningNow, text: r => String(r.runningNow), title: 'orders today: splitting or in process — not the period', render: r => n(r.runningNow) }] },
    party: { label: 'By party', rows: rep?.byParty || [], id: r => r.party, noun: 'row', empty: 'No parties.', search: r => [r.party],
      cols: [{ key: 'party', label: 'Party', width: 250, pin: true, sort: r => r.party, text: r => r.party, render: r => <b>{r.party}</b> }, ...flow(),
        { key: 'openKgNow', label: 'Open kg now', width: 110, num: true, sort: r => r.openKgNow, text: r => String(r.openKgNow), title: 'kg of this party’s orders not done or cancelled today — not the period', render: r => kg(r.openKgNow) }] },
    issues: { label: 'Faulty and FOB', rows: rep?.issues || [], id: r => `${r.kind}|${r.code}|${r.type}`, noun: 'line', empty: 'No faulty or FOB was raised in this period.', search: r => [r.kind, r.process, r.code, r.type],
      cols: [{ key: 'kind', label: 'Record', width: 90, pin: true, sort: r => r.kind, text: r => r.kind, render: r => <span className={'spl-stg ' + (r.kind === 'Faulty' ? 'bad' : 'wait')}>{r.kind}</span> },
        { key: 'process', label: 'Raised at', width: 150, sort: r => r.process, text: r => `${r.process} ${r.code}`, render: r => <span><b>{r.process}</b> <span className="ord-tiny">{r.code}</span></span> },
        { key: 'type', label: 'Type', width: 220, sort: r => r.type, text: r => r.type },
        { key: 'n', label: 'Count', width: 76, num: true, sort: r => r.n, text: r => String(r.n), render: r => n(r.n) },
        { key: 'kg', label: 'Kg', width: 96, num: true, sort: r => r.kg, text: r => String(r.kg), render: r => kg(r.kg) },
        { key: 'open', label: 'Open now', width: 90, num: true, sort: r => r.open, text: r => String(r.open), title: 'waiting for a decision today', render: r => n(r.open, '#B91C1C') },
        { key: 'repairing', label: 'In repair now', width: 104, num: true, sort: r => r.repairing, text: r => String(r.repairing), render: r => n(r.repairing, '#B45309') },
        { key: 'closed', label: 'Closed', width: 80, num: true, sort: r => r.closed, text: r => String(r.closed), render: r => n(r.closed, '#047857') }] },
  }), [rep])   // eslint-disable-line react-hooks/exhaustive-deps
  const view = VIEWS[tab] || VIEWS.day
  const t = rep?.totals || {}

  const exportExcel = async () => {
    if (!rep) return
    const XLSX = await import('xlsx')
    const wb = XLSX.utils.book_new()
    const sums = (r: any, o = true) => ({ ...(o ? { 'Orders received': r.orders, 'Kg received': r.ordersKg } : {}), 'Steps done': r.steps, 'Kg processed': r.stepsKg,
      Dispatched: r.dispatched, 'Kg dispatched': r.dispatchedKg, Faulty: r.faulty, 'Faulty kg': r.faultyKg, FOB: r.fob, 'FOB kg': r.fobKg })
    const sheet = (name: string, rows: any[]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ '': 'Nothing in this period' }]), name)
    sheet('Summary', [{ Period: `${dmy(rep.from)} to ${dmy(rep.to)}`, ...sums(t) }])
    sheet('By day', rep.byDay.map((r: any) => ({ Day: dmy(r.day), Weekday: dayName(r.day), ...sums(r) })))
    sheet('By process', rep.byProcess.map((r: any) => ({ Process: r.name, Code: r.code, 'Steps done': r.steps, 'Kg processed': r.stepsKg, Faulty: r.faulty, 'Faulty kg': r.faultyKg, FOB: r.fob, 'FOB kg': r.fobKg, 'Faulty + FOB %': r.issuePct ?? '' })))
    sheet('By supervisor', rep.bySupervisor.map((r: any) => ({ Supervisor: r.name, ...sums(r), 'Waiting now': r.waitingNow, 'Running now': r.runningNow })))
    sheet('By party', rep.byParty.map((r: any) => ({ Party: r.party, ...sums(r), 'Open kg now': r.openKgNow })))
    sheet('Faulty and FOB', rep.issues.map((r: any) => ({ Record: r.kind, 'Raised at': r.process, Code: r.code, Type: r.type, Count: r.n, Kg: r.kg, 'Open now': r.open, 'In repair now': r.repairing, Closed: r.closed })))
    XLSX.writeFile(wb, `DyeFlow-report-${rep.from}-to-${rep.to}.xlsx`)
  }

  const pb = (on: boolean): React.CSSProperties => ({ padding: '5px 11px', fontSize: 12, fontWeight: on ? 700 : 500, borderRadius: 7, cursor: 'pointer',
    border: '1px solid ' + (on ? 'var(--accent)' : 'var(--border-light)'), background: on ? 'var(--accent)' : 'var(--bg-primary)', color: on ? '#fff' : 'var(--text-secondary)' })
  const two = (a: number, b: number) => <span>{(a || 0).toLocaleString('en-IN')} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-tertiary)' }}>· {kgf(b)} kg</span></span>

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      {/* period */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 12, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '8px 12px' }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginRight: 4 }}>Period</span>
        {PERIODS.map(([k, l]) => <button key={k} style={pb(pkey === k)} onClick={() => pick(k)}>{l}</button>)}
        <span style={{ width: 1, height: 22, background: 'var(--border-light)', margin: '0 6px' }} />
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>From</span>
        <input type="date" value={range.from} max={range.to || today} onChange={e => custom('from', e.target.value)} style={{ width: 150, fontSize: 12, padding: '4px 8px', borderColor: pkey === 'custom' ? 'var(--accent)' : undefined }} />
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>To</span>
        <input type="date" value={range.to} min={range.from} max={today} onChange={e => custom('to', e.target.value)} style={{ width: 150, fontSize: 12, padding: '4px 8px', borderColor: pkey === 'custom' ? 'var(--accent)' : undefined }} />
        {loading && <span className="ord-tiny" style={{ marginLeft: 6 }}>Loading…</span>}
      </div>
      {err && <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600, marginBottom: 10 }}>{err}</div>}
      <RecordGrid key={tab} code="RP" color="#4338CA" title="Reports"
        subtitle={rep ? `${dmy(rep.from)} to ${dmy(rep.to)} · India dates` : 'Pick a period'}
        kpis={[{ label: 'Orders received', value: two(t.orders, t.ordersKg) }, { label: 'Steps done', value: two(t.steps, t.stepsKg), color: '#047857' },
          { label: 'Dispatched', value: two(t.dispatched, t.dispatchedKg), color: '#185FA5' },
          { label: 'Faulty raised', value: two(t.faulty, t.faultyKg), color: t.faulty ? '#B91C1C' : undefined }, { label: 'FOB raised', value: two(t.fob, t.fobKg), color: t.fob ? '#B45309' : undefined }]}
        tabs={Object.entries(VIEWS).map(([k, v]) => ({ key: k, label: v.label, match: () => true, count: v.rows.length }))}
        defaultTab="day" tab={tab} onTab={setTab}
        rows={view.rows} columns={view.cols} idOf={view.id} prefPage={`reports-${tab}`} noun={view.noun}
        barExtra={<><button className="ord-btn" onClick={exportExcel} disabled={!rep}>⬇ Excel (all tabs)</button>
          <button className="ord-btn" onClick={() => { setCopied(false); setWa(true) }} disabled={!rep}>💬 WhatsApp summary</button></>}
        searchPlaceholder="Search…" searchFields={view.search}
        onRefresh={load}
        legend={<>Orders received = created in the period (cancelled not counted) · Steps done = marked ✓ Done on that day, with the batch&apos;s kg · Dispatched = Dispatch step marked done · Faulty / FOB = raised in the period · columns ending in “now” are today&apos;s position, not the period&apos;s</>}
        emptyText={rep ? view.empty : 'Loading…'} />
      {wa && rep && (() => { const text = whatsappText(rep); return (
        <div className="modal-overlay" onClick={() => setWa(false)}>
          <div className="modal" style={{ maxWidth: 520 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><span className="modal-title">WhatsApp summary — {rep.from === rep.to ? dmy(rep.from) : `${dmy(rep.from)} to ${dmy(rep.to)}`}</span><button className="small" onClick={() => setWa(false)}>✕</button></div>
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 12.5, lineHeight: 1.55, background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 8, padding: '10px 14px', margin: '0 0 12px', maxHeight: 400, overflowY: 'auto' }}>{text}</pre>
            <div className="ord-tiny" style={{ marginBottom: 10 }}>The same numbers as the page, for the period picked. *stars* show as bold in WhatsApp.</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setWa(false)}>Close</button>
              <button onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2500) }).catch(() => alert('Could not copy — select the text and copy it by hand.'))}>{copied ? '✓ Copied' : '📋 Copy for WhatsApp'}</button>
              <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><button className="primary">Open WhatsApp</button></a>
            </div>
          </div>
        </div>) })()}
    </div>
  )
}
