'use client'
// Setup → Data Health (admin only): what the nightly check found that should
// never happen in Lab data (lib/labHealth.ts), and the nightly Lab backups
// (lib/labBackup.ts, kept 30 days).
import { useCallback, useEffect, useState } from 'react'

const when = (v: any) => v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'
const isReq = (id: string) => /^LR-\d+/.test(id)
const isInd = (id: string) => /^LAB-IND-/.test(id)

export default function DataHealthPage() {
  const [d, setD] = useState<any>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(() => fetch('/api/lab-health', { cache: 'no-store' }).then(r => r.json()).then(j => j.ok ? setD(j) : setMsg('⚠ ' + (j.error || 'Could not load'))), [])
  useEffect(() => { load() }, [load])
  const post = async (action: string) => {
    setBusy(action); setMsg('')
    try {
      const j = await fetch('/api/lab-health', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) }).then(r => r.json())
      if (!j.ok) { setMsg('⚠ ' + (j.error || 'Failed')); return }
      if (action === 'run') { setD((p: any) => ({ ...p, health: j.health })); setMsg(j.health.problems.length ? `Checked ${j.health.checked} requests — ${j.health.problems.length} kind(s) of problem` : `✓ Checked ${j.health.checked} requests — no problems`) }
      else { setD((p: any) => ({ ...p, backups: j.backups })); setMsg(`✓ Backup ${j.file} made (${Math.round((j.bytes || 0) / 1024)} KB)`) }
    } catch { setMsg('⚠ Network error') } finally { setBusy('') }
  }
  const open = (id: string) => {
    if (isReq(id)) window.location.href = `/lab/requested?open=${encodeURIComponent(id)}`
    else if (isInd(id)) window.location.href = `/lab/indent?open=${encodeURIComponent(id)}`
  }
  const h = d?.health
  const card: React.CSSProperties = { background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, padding: 14, marginBottom: 14 }
  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <div style={{ fontSize: 20, fontWeight: 800, marginBottom: 2 }}>🩺 Data Health</div>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>Every morning at 9:00 DyeFlow checks Lab data for things that should never happen, and makes a backup of every Lab table.</div>
      {msg && <div style={{ fontSize: 13, fontWeight: 600, padding: '8px 12px', borderRadius: 8, marginBottom: 10, background: msg.startsWith('⚠') ? '#FEF2F2' : 'var(--success-light)', color: msg.startsWith('⚠') ? '#991B1B' : 'var(--success)' }}>{msg}</div>}

      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
          <b>Lab data check</b>
          <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>{h ? `last run ${when(h.at)} · ${h.checked} requests` : 'not run yet'}</span>
          <button className="small primary" style={{ marginLeft: 'auto' }} disabled={!!busy} onClick={() => post('run')}>{busy === 'run' ? 'Checking…' : 'Run now'}</button>
        </div>
        {!h ? null : h.problems.length === 0 ? <div style={{ color: 'var(--success)', fontWeight: 700 }}>✓ No problems found.</div>
          : h.problems.map((p: any) => <div key={p.key} style={{ border: '1px solid #FCA5A5', background: '#FEF2F2', borderRadius: 8, padding: 10, marginBottom: 8 }}>
            <div style={{ fontWeight: 800, color: '#991B1B' }}>⚠ {p.title} ({p.items.length})</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '2px 0 6px' }}>{p.why}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12 }}>{p.items.slice(0, 60).map((it: any, i: number) =>
              <span key={i} style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 6, padding: '2px 7px' }}>
                {isReq(it.id) || isInd(it.id) ? <a href="#" onClick={e => { e.preventDefault(); open(it.id) }} style={{ fontWeight: 700 }}>{it.id}</a> : <b>{it.id}</b>}{it.note ? ` · ${it.note}` : ''}
              </span>)}{p.items.length > 60 && <span>… +{p.items.length - 60} more</span>}</div>
          </div>)}
      </div>

      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
          <b>Lab backups</b><span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>every night, last 30 days kept · restore: scripts/lab-restore.mjs</span>
          <button className="small" style={{ marginLeft: 'auto' }} disabled={!!busy} onClick={() => post('backup')}>{busy === 'backup' ? 'Making…' : 'Back up now'}</button>
        </div>
        {!(d?.backups || []).length ? <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>No backup yet (the first one is made tonight at 9:00 — or click "Back up now").</div>
          : <table style={{ borderCollapse: 'collapse', fontSize: 12 }}><tbody>{d.backups.map((b: any) => <tr key={b.name}>
            <td style={{ padding: '4px 10px 4px 0' }}>{b.day.split('-').reverse().join('/')}</td>
            <td style={{ padding: '4px 10px', color: 'var(--text-tertiary)' }}>{b.bytes ? `${Math.round(b.bytes / 1024)} KB` : ''}</td>
            <td style={{ padding: '4px 0' }}><a href={`/api/lab-health?download=${encodeURIComponent(b.name)}`}>⬇ Download</a></td>
          </tr>)}</tbody></table>}
      </div>
    </div>
  )
}
