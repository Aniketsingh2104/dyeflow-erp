'use client'
// FMS Overview — one row per process (Process Master order) with the same
// rules as each process's FMS sheet, worked out on the server
// (GET /api/fms/overview, lib/fmsOverview.ts):
//   Running here   at this step now, not on hold
//   Late / Due today   the Date Calculator's date for this step (India date)
//   No planned date    running here without a date — Done / Faulty / FOB locked
//   Coming next    running at the step just before this one in its route
//   On hold        here, but the order or batch is on hold
//   Oldest here    days since the batch reached this step
//   Done           steps marked done here today / in the last 7 days
// First row: batches not started yet (First Process).
import React, { useCallback, useEffect, useState } from 'react'
import RecordGrid, { RGCol } from '@/components/RecordGrid'
import { useAutoRefresh } from '@/components/useAutoRefresh'

const kgf = (v: number) => Math.round(v || 0).toLocaleString('en-IN')

export default function FmsOverviewPage() {
  const [rows, setRows] = useState<any[]>([])
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('busy')

  const load = useCallback(async () => {
    const res = await fetch('/api/fms/overview', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (!res?.ok) { setErr(res?.error || 'Could not load — try again'); return }
    setErr('')
    const first = res.first ? [{ ...res.first, code: '__first', name: 'Waiting to start', order: -1, isFirst: true }] : []
    setRows([...first, ...(res.rows || [])]); setLoaded(true)
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())

  const procs = rows.filter(r => !r.isFirst)
  const sum = (k: string) => procs.reduce((t, r) => t + (r[k] || 0), 0)
  const busy = (r: any) => r.isFirst ? r.waiting > 0 : (r.running || r.coming || r.hold || r.faulty || r.fob || r.doneToday || r.noDate) > 0
  const num = (v: number, color?: string, bold = true) => v ? <span style={{ fontWeight: bold ? 700 : 500, color }}>{v}</span> : <span className="ord-nil">·</span>
  const href = (r: any) => r.isFirst ? '/first-process-batch' : `/fms/${encodeURIComponent(r.code)}`

  const cols: RGCol[] = [
    { key: 'proc', label: 'Process', width: 190, pin: true, sort: r => r.order, text: r => `${r.name} ${r.isFirst ? '' : r.code}`,
      render: r => <div><a href={href(r)} style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{r.name}</a>
        <div className="ord-tiny">{r.isFirst ? 'First Process · not started' : `${r.code} · step ${r.order}`}</div></div> },
    { key: 'running', label: 'Running here', width: 120, num: true, sort: r => r.isFirst ? r.waiting : r.running, title: 'at this step now, not on hold',
      render: r => r.isFirst
        ? <div><b style={{ color: '#185FA5' }}>{r.waiting}</b> <span className="ord-tiny">waiting</span><div className="ord-tiny">{kgf(r.kg)} kg</div></div>
        : r.running ? <div><b>{r.running}</b><div className="ord-tiny">{kgf(r.kg)} kg</div></div> : <span className="ord-nil">·</span> },
    { key: 'late', label: 'Late', width: 70, num: true, sort: r => r.late || 0, title: 'planned date for this step has passed', render: r => num(r.late, '#B91C1C') },
    { key: 'due', label: 'Due today', width: 84, num: true, sort: r => r.dueToday || 0, render: r => num(r.dueToday, '#B45309') },
    { key: 'nodate', label: 'No planned date', width: 110, num: true, sort: r => r.noDate || 0, title: 'no Date Calculator date — Done / Faulty / FOB are locked on the FMS sheet',
      render: r => r.noDate ? <a href={r.isFirst ? '/first-process-batch' : '/date-calculator'} style={{ fontWeight: 700, color: '#B45309', textDecoration: 'none' }}>🔒 {r.noDate}</a> : <span className="ord-nil">·</span> },
    { key: 'coming', label: 'Coming next', width: 96, num: true, sort: r => r.coming || 0, title: 'running at the step just before this one', render: r => num(r.coming, undefined, false) },
    { key: 'hold', label: 'On hold', width: 76, num: true, sort: r => r.hold || 0, render: r => num(r.hold, '#B45309') },
    { key: 'oldest', label: 'Oldest here', width: 92, num: true, sort: r => r.oldestDays ?? -1, title: 'days since the oldest batch reached this step',
      render: r => r.oldestDays == null || (!r.running && !r.waiting && !r.hold) ? <span className="ord-nil">·</span> : <span>{r.oldestDays === 0 ? 'today' : `${r.oldestDays} d`}</span> },
    { key: 'done', label: 'Done today', width: 96, num: true, sort: r => r.doneToday || 0,
      render: r => r.isFirst ? <span className="ord-nil">·</span> : <div>{num(r.doneToday, '#047857')}<div className="ord-tiny">{r.done7 ? `${r.done7} in 7 d` : ''}</div></div> },
    { key: 'faulty', label: 'Faulty open', width: 88, num: true, sort: r => r.faulty || 0,
      render: r => r.faulty ? <a href="/faulty" style={{ fontWeight: 700, color: '#B91C1C', textDecoration: 'none' }}>{r.faulty}</a> : <span className="ord-nil">·</span> },
    { key: 'fob', label: 'FOB open', width: 80, num: true, sort: r => r.fob || 0,
      render: r => r.fob ? <a href="/fob" style={{ fontWeight: 700, color: '#6D28D9', textDecoration: 'none' }}>{r.fob}</a> : <span className="ord-nil">·</span> },
    { key: 'open', label: '', width: 90, noFilter: true, render: r => <a href={href(r)} className="ord-btn" style={{ textDecoration: 'none', padding: '3px 10px', fontSize: 11.5 }}>Open →</a> },
  ]

  return (
    <>
      {err && <div style={{ margin: '12px 20px 0', background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', borderRadius: 8, padding: '8px 12px', fontSize: 12.5 }}>⚠ {err}</div>}
      <RecordGrid code="FMS" color="#2563EB" title="FMS Overview"
        subtitle="Where every batch is now · same rules as each process's FMS sheet"
        kpis={[{ label: 'Running', value: <>{sum('running')} <span style={{ fontSize: 12, fontWeight: 500 }}>· {kgf(sum('kg'))} kg</span></> },
          { label: 'Late', value: sum('late'), color: sum('late') ? '#B91C1C' : undefined },
          { label: 'Running without date', value: sum('noDate'), color: sum('noDate') ? '#B45309' : undefined },
          { label: 'Done today', value: sum('doneToday'), color: sum('doneToday') ? '#047857' : undefined }]}
        tabs={[{ key: 'busy', label: 'Busy', match: busy }, { key: 'all', label: 'All processes', match: () => true }]}
        defaultTab="busy" tab={tab} onTab={setTab}
        rows={rows} columns={cols} idOf={r => r.code} prefPage="fms-overview" noun="step"
        defaultSort={{ key: 'proc', dir: 1 }}
        searchPlaceholder="Search process…" searchFields={r => [r.name, r.code]}
        onRefresh={load}
        legend={<>Late / Due today = the Date Calculator&apos;s date for that step (India date) · 🔒 No planned date = Done / Faulty / FOB are locked until the Date Calculator gives one · Coming next = running at the step just before · Oldest here = days since the batch reached the step · click a process to open its FMS sheet</>}
        emptyText={loaded ? 'Nothing running at any process.' : 'Loading…'} />
    </>
  )
}
