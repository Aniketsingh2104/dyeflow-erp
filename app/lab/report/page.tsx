'use client'
// Lab Report (C3): how long each Lab step takes and how often it is on time,
// per unit / branch / party, per Lab user, and issues — for requests made in
// the date range. Every table: ⬇ Excel. A count opens those requests.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { RequestLink } from '../_panel'
import LabHelp from '../_help'

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const hrs = (h: number | null) => h === null || h === undefined ? '-' : h >= 24 ? `${(h / 24).toFixed(1)} d` : `${h.toFixed(1)} h`
const pc = (v: number | null) => v === null || v === undefined ? '-' : `${v} %`

async function excel(rows: Record<string, any>[], name: string) {
  if (!rows.length) return
  const XLSX = await import('xlsx')
  const ws = XLSX.utils.json_to_sheet(rows)
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 28))
  XLSX.writeFile(wb, `${name.replace(/\s+/g, '_')}_${ymd(new Date()).replace(/-/g, '')}.xlsx`)
}

export default function LabReportPage() {
  const now = new Date()
  const [from, setFrom] = useState(ymd(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [to, setTo] = useState(ymd(now))
  const [unit, setUnit] = useState(''), [branch, setBranch] = useState(''), [party, setParty] = useState('')
  const [data, setData] = useState<any>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [drill, setDrill] = useState<{ title: string; ids: string[] } | null>(null)
  useEffect(() => {   // ?from=&to= from the monthly mail
    const sp = new URLSearchParams(window.location.search)
    if (sp.get('from')) setFrom(sp.get('from')!); if (sp.get('to')) setTo(sp.get('to')!)
  }, [])
  const load = useCallback(async () => {
    setBusy(true); setErr('')
    try {
      const p = new URLSearchParams({ type: 'report', from, to, ...(unit ? { unit } : {}), ...(branch ? { branch } : {}), ...(party ? { party } : {}) })
      const j = await fetch(`/api/lab?${p}`, { cache: 'no-store' }).then(r => r.json())
      if (j.ok) setData(j.data); else setErr(j.error || 'Could not load')
    } catch { setErr('Network error') } finally { setBusy(false) }
  }, [from, to, unit, branch, party])
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t) }, [load])

  const inp: React.CSSProperties = { padding: '6px 9px', fontSize: 12, border: '1px solid var(--border-medium)', borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-primary)', width: 'auto' }
  const th: React.CSSProperties = { padding: '8px 10px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', borderBottom: '1px solid var(--border-light)', whiteSpace: 'nowrap', background: 'var(--bg-secondary)' }
  const td: React.CSSProperties = { padding: '7px 10px', fontSize: 12, borderBottom: '1px solid var(--border-light)' }
  const link = (n: number, title: string, ids: string[]) => n ? <span style={{ cursor: 'pointer', color: 'var(--accent)', fontWeight: 700, textDecoration: 'underline dotted' }} onClick={() => setDrill({ title, ids })}>{n}</span> : <>0</>
  const Card = ({ title, children, onExcel }: { title: string; children: React.ReactNode; onExcel?: () => void }) => (
    <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, marginBottom: 14, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', borderBottom: '1px solid var(--border-light)' }}>
        <b style={{ fontSize: 13 }}>{title}</b>{onExcel && <button className="xs" style={{ marginLeft: 'auto' }} onClick={onExcel}>⬇ Excel</button>}
      </div>
      <div style={{ overflowX: 'auto' }}>{children}</div>
    </div>)
  const groupTable = (rows: any[], label: string) => (
    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
      <thead><tr>{[label, 'Requests', 'Approved', 'First time', 'Rejected', 'Rechecks', 'Cancelled', 'Open', 'Avg days to approval'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(g => <tr key={g.key}>
        <td style={{ ...td, fontWeight: 700 }}>{g.key}</td><td style={td}>{link(g.requests, `${label} ${g.key}`, g.ids)}</td>
        <td style={td}>{g.approved}</td><td style={td}>{g.approvedFirstTime}{g.approved + g.rejected ? <span style={{ color: 'var(--text-tertiary)' }}> ({Math.round(g.approvedFirstTime / (g.approved + g.rejected) * 100)} %)</span> : null}</td>
        <td style={td}>{g.rejected}</td><td style={td}>{g.rechecks}</td><td style={td}>{g.cancelled}</td><td style={td}>{g.open}</td>
        <td style={td}>{g.avgDaysToApproval === null ? '-' : g.avgDaysToApproval.toFixed(1)}</td></tr>)}</tbody>
    </table>)
  const groupExcel = (rows: any[], label: string) => () => excel(rows.map(g => ({ [label]: g.key, Requests: g.requests, Approved: g.approved, 'Approved first time': g.approvedFirstTime,
    Rejected: g.rejected, Rechecks: g.rechecks, Cancelled: g.cancelled, Open: g.open, 'Avg days to approval': g.avgDaysToApproval === null ? '' : +g.avgDaysToApproval.toFixed(1) })), `Lab report by ${label}`)
  const t = data?.totals

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center' }}><div style={{ fontSize: 20, fontWeight: 800, marginBottom: 2 }}>📊 Lab Report</div><span style={{ marginLeft: 'auto' }}><LabHelp page="report" /></span></div>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>Requests made in the date range. Times are from one step to the next; "on time" uses the same planned dates (working days) as Lab FMS and the PC page. Cancelled requests count only as cancelled.</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <span style={{ fontSize: 12 }}>From</span><input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} style={inp} />
        <span style={{ fontSize: 12 }}>to</span><input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} style={inp} />
        <select value={unit} onChange={e => setUnit(e.target.value)} style={inp}><option value="">All Units</option>{(data?.units || []).map((u: string) => <option key={u} value={u}>{u}</option>)}</select>
        <select value={branch} onChange={e => setBranch(e.target.value)} style={inp}><option value="">All Branches</option>{(data?.branches || []).map((u: string) => <option key={u} value={u}>{u}</option>)}</select>
        <input value={party} onChange={e => setParty(e.target.value)} placeholder="Party…" style={{ ...inp, width: 160 }} />
        {busy && <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Loading…</span>}
      </div>
      {err && <div style={{ color: '#991B1B', fontWeight: 600, marginBottom: 10 }}>⚠ {err}</div>}
      {t && <>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
          {[['Requests', t.requests], ['Approved', t.approved], ['Approved first time', t.approved + t.rejected ? `${Math.round(t.approvedFirstTime / (t.approved + t.rejected) * 100)} %` : '-'],
            ['Rejected', t.rejected], ['Rechecks', t.rechecks], ['Cancelled', t.cancelled], ['Still open', t.open],
            ['Avg request → approval', t.avgDaysToApproval === null ? '-' : `${t.avgDaysToApproval.toFixed(1)} d`]].map(([l, v]) => (
            <div key={l as string} style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '10px 14px', minWidth: 120 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase' }}>{l}</div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>{v}</div>
            </div>))}
        </div>

        <Card title="Each step" onExcel={() => excel(data.steps.map((s: any) => ({ Step: s.step, Done: s.done, 'Average hours': s.avgHours === null ? '' : +s.avgHours.toFixed(1), 'On time %': s.onTimePct ?? '', Late: s.late.length,
          'Worst (request · hours late)': s.worst.map((w: any) => `${w.id} · ${w.lateHours.toFixed(0)}`).join(', ') })), 'Lab report steps')}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
            <thead><tr>{['Step', 'Done', 'Average time', 'On time', 'Late', 'Worst 10 (late by)'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{data.steps.map((s: any) => <tr key={s.step}>
              <td style={{ ...td, fontWeight: 700 }}>{s.step}</td><td style={td}>{s.done}</td><td style={td}>{hrs(s.avgHours)}</td>
              <td style={{ ...td, fontWeight: 700, color: s.onTimePct === null ? undefined : s.onTimePct >= 80 ? '#15803D' : s.onTimePct >= 50 ? '#B45309' : '#B91C1C' }}>{pc(s.onTimePct)}</td>
              <td style={td}>{link(s.late.length, `${s.step} — late`, s.late)}</td>
              <td style={{ ...td, fontSize: 11 }}>{s.worst.map((w: any) => <span key={w.id} style={{ marginRight: 8, whiteSpace: 'nowrap' }}><RequestLink id={w.id} /> {hrs(w.lateHours)}</span>)}</td>
            </tr>)}</tbody>
          </table>
        </Card>
        <Card title="By unit" onExcel={groupExcel(data.byUnit, 'Unit')}>{groupTable(data.byUnit, 'Unit')}</Card>
        <Card title="By branch" onExcel={groupExcel(data.byBranch, 'Branch')}>{groupTable(data.byBranch, 'Branch')}</Card>
        <Card title="By party (top 50)" onExcel={groupExcel(data.byParty, 'Party')}>{groupTable(data.byParty, 'Party')}</Card>
        <Card title="By Lab user" onExcel={() => excel(data.byUser.map((u: any) => ({ User: u.user, 'Steps done': u.steps, 'With a planned date': u.planned, 'On time': u.onTime, 'On time %': u.onTimePct ?? '' })), 'Lab report users')}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 500 }}>
            <thead><tr>{['User', 'Steps done', 'On time'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{data.byUser.length === 0 ? <tr><td colSpan={3} style={{ ...td, color: 'var(--text-tertiary)' }}>No steps with a user recorded in this range.</td></tr>
              : data.byUser.map((u: any) => <tr key={u.user}><td style={{ ...td, fontWeight: 700 }}>{u.user}</td><td style={td}>{u.steps}</td><td style={td}>{pc(u.onTimePct)} <span style={{ color: 'var(--text-tertiary)' }}>({u.onTime} of {u.planned})</span></td></tr>)}</tbody>
          </table>
        </Card>
        <Card title="Issues">
          <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', padding: 12, fontSize: 13 }}>
            <span>Raised: <b>{data.issues.raised}</b></span><span>Open: <b>{data.issues.open}</b></span><span>Solved: <b>{data.issues.solved}</b></span>
            <span>Requests with an issue: <b>{data.issues.requestsWithIssue}</b></span>
            <span>Unit's first reply on average: <b>{hrs(data.issues.avgUnitReplyHours)}</b></span><span>Solved on average: <b>{hrs(data.issues.avgSolveHours)}</b></span>
          </div>
        </Card>
      </>}

      {drill && <div className="modal-overlay" onClick={() => setDrill(null)}>
        <div className="modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
          <div className="modal-header"><span className="modal-title">{drill.title} ({drill.ids.length})</span><button className="small" onClick={() => setDrill(null)}>✕</button></div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, maxHeight: '60vh', overflow: 'auto', fontSize: 13 }}>{drill.ids.map(id => <RequestLink key={id} id={id} />)}</div>
        </div>
      </div>}
    </div>
  )
}
