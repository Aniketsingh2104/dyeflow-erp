'use client'
// Reports → Machine Board: every machine side by side — queue, loads waiting,
// numbered, running now, next up, late, done (GET /api/machines/board, lib/machineBoard.ts).
// Marking Done / Faulty / FOB stays on the machine sheets and FMS sheets.
import React, { useCallback, useEffect, useState } from 'react'
import RecordGrid, { RGCol } from '@/components/RecordGrid'
import { useAutoRefresh } from '@/components/useAutoRefresh'
const kgf = (v: number) => Math.round(v || 0).toLocaleString('en-IN')
const dm = (s?: string) => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : ''
const SECTIONS = ['LongJet', 'UJET', 'Beam', 'Cotton', 'Others']
export default function MachineBoardPage() {
  const [rows, setRows] = useState<any[]>([])
  const [tab, setTab] = useState('busy')
  const [loaded, setLoaded] = useState(false)
  const load = useCallback(async () => {
    const res = await fetch('/api/machines/board', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (res?.ok) { setRows(res.rows || []); setLoaded(true) }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())
  const maxLoads = Math.max(1, ...rows.map(r => r.capacity ? r.kg / r.capacity : 0))
  const dot = <span className="ord-nil">·</span>
  const cols: RGCol[] = [
    { key: 'name', label: 'Machine', width: 200, pin: true, sort: r => r.name.toLowerCase(), text: r => `${r.name} ${r.section}`,
      render: r => <div><a href={`/machines/${r.id}`} style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{r.name}</a><div className="ord-tiny">{r.section} · {r.capacity} kg</div></div> },
    { key: 'queue', label: 'Queue', width: 130, num: true, sort: r => r.n, title: 'batches still to run on this machine',
      render: r => r.n ? <div><b>{r.n}</b> <span className="ord-tiny">batches</span><div className="ord-tiny">{kgf(r.kg)} kg</div></div> : <span className="ord-tiny" style={{ color: '#15803D', fontWeight: 600 }}>free</span> },
    { key: 'loads', label: 'Loads waiting', width: 210, sort: r => r.capacity ? r.kg / r.capacity : 0, title: 'queue kg ÷ capacity',
      render: r => { if (!r.n) return dot
        const l = r.capacity ? r.kg / r.capacity : 0
        const c = l >= 20 ? '#DC2626' : l >= 8 ? '#D97706' : '#16A34A'
        return <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ flex: 1, height: 8, background: 'var(--border-light)', borderRadius: 4, overflow: 'hidden' }}><div style={{ width: `${Math.max(3, l / maxLoads * 100)}%`, height: '100%', background: c, borderRadius: 4 }} /></div>
          <b style={{ minWidth: 62, textAlign: 'right', color: c }}>≈ {l < 10 ? l.toFixed(1) : Math.round(l)}</b></div> } },
    { key: 'numbered', label: 'Numbered', width: 120, num: true, sort: r => r.numbered, title: 'on the machine sheet with a number · the rest wait for a number',
      render: r => !r.n ? dot : <div><b>{r.numbered}</b> <span className="ord-tiny">of {r.n}</span>{r.n - r.numbered > 0 && <div className="ord-tiny" style={{ color: '#B45309' }}>{r.n - r.numbered} without number</div>}</div> },
    { key: 'running', label: 'Running now', width: 96, num: true, sort: r => r.running, title: 'batches at this machine’s step right now', render: r => r.running ? <b style={{ color: '#185FA5' }}>{r.running}</b> : dot },
    { key: 'next', label: 'Next up', width: 230, text: r => r.next ? `${r.next.batch} ${r.next.color}` : '',
      render: r => r.next ? <div><b>#{r.next.no}</b> {r.next.batch}<div className="ord-tiny">{r.next.color} · {kgf(r.next.kg)} kg · {dm(r.next.dt)}</div></div> : dot },
    { key: 'late', label: 'Late', width: 66, num: true, sort: r => r.late, title: 'machine date passed', render: r => r.late ? <b style={{ color: '#B91C1C' }}>{r.late}</b> : dot },
    { key: 'done', label: 'Done today', width: 96, num: true, sort: r => r.done7,
      render: r => <div>{r.doneToday ? <b style={{ color: '#047857' }}>{r.doneToday}</b> : dot}<div className="ord-tiny">{r.done7 ? `${r.done7} in 7 d` : ''}</div></div> },
    { key: 'open', label: '', width: 110, noFilter: true, render: r => <a href={`/machines/${r.id}`} className="ord-btn" style={{ textDecoration: 'none', padding: '3px 10px', fontSize: 11.5 }}>Open sheet →</a> },
  ]
  const busy = rows.filter(r => r.n > 0)
  return <RecordGrid code="MC" color="#7C3AED" title="Machine Board"
    subtitle="Every machine side by side — what is waiting on each"
    kpis={[{ label: 'Machines with work', value: <>{busy.length} <span style={{ fontSize: 12, fontWeight: 500 }}>of {rows.length}</span></> },
      { label: 'Free machines', value: rows.length - busy.length, color: '#15803D' },
      { label: 'Steps waiting', value: <>{rows.reduce((t, r) => t + r.n, 0)} <span style={{ fontSize: 12, fontWeight: 500 }}>· {kgf(rows.reduce((t, r) => t + r.kg, 0))} kg</span></> },
      { label: 'Without number', value: rows.reduce((t, r) => t + r.n - r.numbered, 0), color: '#B45309' }]}
    tabs={[{ key: 'busy', label: 'With work', match: (r: any) => r.n > 0 }, { key: 'free', label: 'Free', match: (r: any) => !r.n },
      ...SECTIONS.map(s => ({ key: s, label: s, match: (r: any) => r.section === s })), { key: 'all', label: 'All', match: () => true }]}
    defaultTab="busy" tab={tab} onTab={setTab}
    rows={rows} columns={cols} idOf={r => r.id} prefPage="machine-board" noun="machine"
    defaultSort={{ key: 'loads', dir: -1 }}
    searchPlaceholder="Search machine…" searchFields={r => [r.name, r.section]}
    onRefresh={load}
    legend={<>Queue = batches whose step on this machine is not done yet (a batch with two machine steps counts on both) · Loads waiting = queue kg ÷ capacity (red 20+, amber 8+) · Numbered = has a number on the machine sheet · click a machine to open its sheet</>}
    emptyText={loaded ? 'No machines.' : 'Loading…'} />
}
