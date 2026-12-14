'use client'
// PC — every overdue Lab task, for ALL units and parties (the user's Data
// access is ignored here on purpose; give this page only to PC staff).
// One row per request that is late at its current step (lib/labPlan.ts), most
// late first. PC can write a follow-up remark per row.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { StatCard, fmtDateTime } from '../_shared'
import { currentTask, workDaysFrom } from '@/lib/labPlan'
import { RequestLink, IndentLink } from '../_panel'
import SheetCell from '@/components/SheetCell'
import { usePageEdit } from '@/components/PageGuard'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import LabHelp from '../_help'

const lateText = (ms: number) => {
  const h = Math.floor(ms / 3600000)
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h`
}

export default function PcLabPage() {
  const { canEdit } = usePageEdit()
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [stage, setStage] = useState('all')
  const [unit, setUnit] = useState('all')
  const [q, setQ] = useState('')
  const [showAll, setShowAll] = useState(false)      // also the ones not late yet
  const [now, setNow] = useState(Date.now())

  const load = useCallback(async () => {
    const r = await fetch('/api/lab?type=pc', { cache: 'no-store' }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!r.ok) { setError(r.error || 'Could not load'); return }
    setError(''); setData(r); setNow(Date.now())
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(load)

  const rows = useMemo(() => {
    if (!data) return []
    const ind = new Map((data.indents || []).map((i: any) => [i.id, i]))
    const wd = workDaysFrom(data.workdays)
    return (data.requests as any[]).map(r => {
      const t = currentTask(r, data.issues || [], data.settings || {}, wd)
      if (!t) return null
      const late = now - t.planned.getTime()
      return { r, t, late, indent: ind.get(r.indent_id) as any }
    }).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.late - a.late)
  }, [data, now])

  if (error && !data) return <div className="content"><div className="card" style={{ padding: 24, color: '#991B1B' }}>⚠ {error}</div></div>
  if (!data) return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>Loading…</div>

  const overdue = rows.filter(x => x.late > 0)
  const group = (s: string) => s.split(' — ')[0].split(' / ')[0]
  const stages = [...new Set(overdue.map(x => group(x.t.stage)))]
  const units = [...new Set(rows.map(x => x.r.unit).filter(Boolean))].sort()
  const s = q.trim().toLowerCase()
  const shown = (showAll ? rows : overdue).filter(x =>
    (stage === 'all' || group(x.t.stage) === stage) && (unit === 'all' || x.r.unit === unit) &&
    (!s || [x.r.id, x.r.indent_id, x.r.party, x.r.shade_pantone, x.r.quality, x.t.waitingOn, x.indent?.request_given_by, x.r.fms_data?.chartNumber].some(v => String(v || '').toLowerCase().includes(s))))

  const th: React.CSSProperties = { padding: '9px 10px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', borderBottom: '1px solid var(--border-light)', whiteSpace: 'nowrap' }
  const td: React.CSSProperties = { padding: '8px 10px', fontSize: 12 }
  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <StatCard label="Overdue Lab tasks" value={overdue.length} color="var(--danger)" />
        <span style={{ marginLeft: 'auto', alignSelf: 'flex-start' }}><LabHelp page="pc-lab" /></span>
        <StatCard label="Late more than 3 days" value={overdue.filter(x => x.late > 3 * 86400000).length} color="#B45309" />
        <StatCard label="Waiting on Lab" value={overdue.filter(x => x.t.waitingOn === 'Lab').length} color="var(--accent)" />
        <StatCard label="Waiting on others" value={overdue.filter(x => x.t.waitingOn !== 'Lab').length} color="var(--purple)" />
        <StatCard label="Open requests (all)" value={rows.length} color="var(--text-secondary)" />
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search request / party / shade / person…" style={{ width: 260, padding: '6px 10px', fontSize: 12 }} />
        <select value={stage} onChange={e => setStage(e.target.value)} style={{ width: 'auto', padding: '6px 10px', fontSize: 12 }}>
          <option value="all">All stages</option>
          {stages.map(x => <option key={x} value={x}>{x}</option>)}
        </select>
        <select value={unit} onChange={e => setUnit(e.target.value)} style={{ width: 'auto', padding: '6px 10px', fontSize: 12 }}>
          <option value="all">All units</option>
          {units.map(x => <option key={x} value={x}>{x}</option>)}
        </select>
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
          <input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} style={{ width: 'auto', margin: 0 }} /> also show not-yet-late
        </label>
        <span style={{ flex: 1 }} />
        <RefreshStamp />
        <button className="small" onClick={load}>⟳</button>
      </div>
      {error && <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 6, padding: '6px 10px', fontSize: 12, marginBottom: 8 }}>⚠ {error}</div>}

      <div className="lab-table-wrap" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        {shown.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 48, color: 'var(--success)', fontSize: 15, fontWeight: 600 }}>✓ No overdue Lab tasks{s || stage !== 'all' || unit !== 'all' ? ' for this filter' : ''}.</div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1250 }}>
            <thead style={{ background: 'var(--bg-secondary)' }}><tr>
              {['Request', 'Indent', 'Unit', 'Party', 'Quality', 'Shade / Pantone', 'Given by · Branch', 'Late at', 'Waiting on', 'Planned', 'Late by', 'PC remark'].map(h => <th key={h} style={th}>{h}</th>)}
            </tr></thead>
            <tbody>
              {shown.map(({ r, t, late, indent }, i) => (
                <tr key={r.id} style={{ background: i % 2 ? 'var(--bg-secondary)' : 'var(--bg-primary)', borderBottom: '1px solid var(--border-light)' }}>
                  <td style={{ ...td, fontWeight: 700 }}><RequestLink id={r.id} />
                    {r.is_recheck && <div style={{ fontSize: 10, color: '#B45309', fontWeight: 600 }}>🔁 Recheck</div>}</td>
                  <td style={td}><IndentLink id={r.indent_id} /></td>
                  <td style={td}>{r.unit || '-'}</td>
                  <td style={{ ...td, fontWeight: 500 }}>{r.party || '-'}</td>
                  <td style={td}>{r.quality || '-'}</td>
                  <td style={td}>{r.shade_pantone || '-'}</td>
                  <td style={td}>{indent?.request_given_by || '-'}{indent?.branch ? ` · ${indent.branch}` : ''}</td>
                  <td style={{ ...td, fontWeight: 600 }}>{t.stage}{r.fms_data?.chartNumber ? <div style={{ fontSize: 10, fontWeight: 400, color: 'var(--text-tertiary)' }}>Chart {r.fms_data.chartNumber}</div> : null}</td>
                  <td style={td}><span style={{ padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700,
                    background: t.waitingOn === 'Lab' ? '#DBEAFE' : '#F3E8FF', color: t.waitingOn === 'Lab' ? '#1E40AF' : '#6B21A8' }}>{t.waitingOn}</span></td>
                  <td style={{ ...td, whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{fmtDateTime(t.planned.toISOString())}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap', fontWeight: 700, color: late > 3 * 86400000 ? '#991B1B' : late > 0 ? '#B45309' : 'var(--success)' }}>
                    {late > 0 ? lateText(late) : `in ${lateText(-late)}`}</td>
                  <td style={{ ...td, padding: '4px 6px', minWidth: 220 }}>
                    <SheetCell column="pcRemark" value={r.pc_remark} width={220} maxLength={500} disabled={!canEdit} placeholder={canEdit ? 'Follow-up note…' : ''}
                      onSave={async v => {
                        const res = await fetch('/api/lab', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'pc_remark', id: r.id, remark: v }) })
                          .then(x => x.json()).catch(() => ({ ok: false }))
                        if (!res.ok) { setError(`${r.id}: remark not saved — ${res.error || 'network error'}`); return false }
                        return true
                      }} />
                    {r.pc_remark_by && <div style={{ fontSize: 9, color: 'var(--text-tertiary)', paddingLeft: 7 }}>{r.pc_remark_by} · {fmtDateTime(r.pc_remark_at)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
