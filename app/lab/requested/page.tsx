'use client'

import { useEffect, useState, useCallback } from 'react'
import { usePageEdit } from '@/components/PageGuard'
import { labApi, labPost, StatCard, IssuesModal, fmtDateTime, genIssueId , ScopeTag, useMyScope, LabRefresh } from '../_shared'

export default function LabRequestedPage() {
  const scopeMine = useMyScope()
  const { canEdit } = usePageEdit()
  // restricted login (unit / party / branch) or View-only: Lab's buttons are hidden
  const myScope = scopeMine || !canEdit
  const [requests, setRequests] = useState<any[]>([])
  const [indents,  setIndents]  = useState<any[]>([])
  const [issues,   setIssues]   = useState<any[]>([])
  const [loading,  setLoading]  = useState(true)
  const [saving,   setSaving]   = useState(false)
  const [toast,    setToast]    = useState('')
  const [issuesModal, setIssuesModal] = useState<string|null>(null)
  const [filter,   setFilter]   = useState('')
  const [unit,     setUnit]     = useState('all')
  // units from Branch & Unit Master
  const [unitList, setUnitList] = useState<string[]>([])
  useEffect(() => {
    fetch('/api/lab-masters', { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (j.ok) setUnitList((j.units || []).filter((u: any) => u.is_active !== false).map((u: any) => u.name)) })
      .catch(() => {})
  }, [])
  const [busyIds,  setBusyIds]  = useState<Set<string>>(new Set())   // rows being saved (only these wait)
  const [picked,   setPicked]   = useState<Set<string>>(new Set())   // ticked rows for the bulk buttons

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [reqRes, issRes, indRes] = await Promise.all([
        labApi({ type: 'requests', recheck: '0' }),
        labApi({ type: 'issues' }),
        labApi({ type: 'indents' }),
      ])
      if (reqRes.ok) setRequests(reqRes.data || [])
      if (issRes.ok) setIssues(issRes.data  || [])
      if (indRes.ok) setIndents(indRes.data || [])
    } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    load()
    const h = () => load(true)
    window.addEventListener('dyeflow-db-updated', h)
    return () => window.removeEventListener('dyeflow-db-updated', h)
  }, [load])

  const pending = requests.filter(r => !r.confirmed)
  const byUnit = unit === 'all' ? pending : pending.filter(r => (r.unit || '') === unit)
  const filtered = filter
    ? byUnit.filter(r => r.indent_id?.toLowerCase().includes(filter.toLowerCase()) ||
        r.party?.toLowerCase().includes(filter.toLowerCase()))
    : byUnit

  const pickedShown = filtered.filter(r => picked.has(r.id))
  const allPicked = filtered.length > 0 && filtered.every(r => picked.has(r.id))
  const togglePick = (id: string) => setPicked(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })

  const openCount = (reqId: string) => issues.filter(i => i.request_id === reqId && !i.solved).length

  const indentById = (id: string) => indents.find(ind => ind.id === id)

  // Two independent confirmations — request only moves to FMS once BOTH are
  // marked. No window.confirm dialog here (matches Greige Register's ERP✓/
  // Sikka✓ one-click pattern, and avoids the confirm-shadowing class of bug).
  // Tick at once on screen, save in the background (no full reload): only the
  // rows being saved wait, every other button stays usable. Works for one row
  // or for all ticked rows. A failed save puts the rows back.
  const mark = async (field: 'sample_received' | 'parameters_ok', ids: string[]) => {
    ids = ids.filter(x => !busyIds.has(x) && !requests.find(r => r.id === x)?.[field])
    if (!ids.length) return
    const at = new Date().toISOString()
    const before = new Map(requests.filter(r => ids.includes(r.id)).map(r => [r.id, r]))
    setRequests(prev => prev.map(r => ids.includes(r.id) ? { ...r, [field]: true, [`${field}_at`]: at } : r))
    setBusyIds(prev => new Set([...prev, ...ids]))
    setPicked(prev => { const n = new Set(prev); ids.forEach(x => n.delete(x)); return n })
    try {
      const res = await labPost({ action: field === 'sample_received' ? 'mark_sample_received' : 'mark_parameters_ok', ids })
      if (!res.ok) {
        setRequests(prev => prev.map(r => before.get(r.id) || r))
        alert('Not saved: ' + (res.error || 'Unknown error')); return
      }
      const moved = new Set<string>(res.movedIds || [])
      const blocked: string[] = res.blockedIds || []
      setRequests(prev => prev.map(r => !ids.includes(r.id) ? r
        : { ...r, [`${field}_at`]: res.at || at, [`${field}_by`]: res.by || null, ...(moved.has(r.id) ? { confirmed: true, confirmed_at: res.at || at } : {}) }))
      const label = field === 'sample_received' ? 'Sample Received' : 'Parameters OK'
      showToast(`✓ ${label}${ids.length > 1 ? ` · ${ids.length} requests` : ''}${moved.size ? ` — ${moved.size} moved to FMS (both done)` : ''}` +
        (blocked.length ? ` · ⚠ ${blocked.length} stay here — open issue (${blocked.slice(0, 3).join(', ')}${blocked.length > 3 ? '…' : ''})` : ''))
    } catch {
      setRequests(prev => prev.map(r => before.get(r.id) || r))
      alert('Not saved: network error')
    } finally {
      setBusyIds(prev => { const n = new Set(prev); ids.forEach(x => n.delete(x)); return n })
    }
  }
  const markSampleReceived = (id: string) => mark('sample_received', [id])
  const markParametersOk  = (id: string) => mark('parameters_ok', [id])

  const toggleIssue = async (id: string) => {
    const r = await labPost({ action: 'toggle_issue', id, solved: !issues.find((i: any) => i.id === id)?.solved })
    if (!r.ok) { alert('Not saved: ' + (r.error || 'Unknown error')); return }
    const res = await labApi({ type: 'issues' })
    if (res.ok) setIssues(res.data || [])
    // the last open issue solved → a request with both ticks moves to FMS now
    if (r.movedToFms) {
      const moved = new Set<string>(r.movedIds || [])
      setRequests(prev => prev.map(x => moved.has(x.id) ? { ...x, confirmed: true } : x))
      showToast(`✓ Issue solved — ${[...moved].join(', ')} moved to Lab FMS`)
    }
  }

  const addIssue = async (requestId: string, desc: string, priority: string) => {
    // the issue number is given by the server
    const r = await labPost({ action: 'create_issue', requestId, description: desc, priority })
    if (!r.ok) { alert('Issue NOT raised: ' + (r.error || 'Unknown error')); return }
    const res = await labApi({ type: 'issues' })
    if (res.ok) setIssues(res.data || [])
    showToast(`✓ Issue ${r.id || ''} raised`)
  }

  const today = pending.filter(r => new Date(r.created_at).toDateString() === new Date().toDateString()).length
  const openTotal = issues.filter(i => !i.solved && pending.some(r => r.id === i.request_id)).length
  const confirmed = requests.filter(r => r.confirmed).length

  // Only blank the page on the true first load; actions here call load()
  // again afterward, which would otherwise wipe the whole page every time.
  if (loading && requests.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>Loading…</div>
  )

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <ScopeTag />
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <StatCard label="Pending Requests" value={pending.length}  color="var(--success)" />
        <StatCard label="Created Today"    value={today}           color="var(--accent)" />
        <StatCard label="Open Issues"      value={openTotal}       color="var(--warning)" />
        <StatCard label="Moved to FMS"     value={confirmed}       color="var(--purple)" />
        <StatCard label="All Requests"     value={requests.length} color="var(--text-secondary)" />
      </div>

      {toast && (
        <div style={{ background: 'var(--success-light)', color: 'var(--success)',
          border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px',
          marginBottom: 10, fontSize: 13, fontWeight: 600 }}>{toast}</div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center' }}>
        <input value={filter} onChange={e => setFilter(e.target.value)}
          placeholder="Filter by indent / party…"
          style={{ width: 240, padding: '6px 10px', fontSize: 12,
            border: '1px solid var(--border-medium)', borderRadius: 5,
            background: 'var(--bg-primary)', color: 'var(--text-primary)' }} />
        {filter && <button className="xs" onClick={() => setFilter('')}>✕</button>}
        <select value={unit} onChange={e => setUnit(e.target.value)} title="Filter by Unit"
          style={{ width: 'auto', padding: '6px 10px', fontSize: 12, border: '1px solid var(--border-medium)',
            borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
          <option value="all">All Units</option>
          {[...new Set([...unitList, ...pending.map(r => r.unit).filter(Boolean)])].map(u => <option key={u} value={u}>{u}</option>)}
        </select>
        {!myScope && pickedShown.length > 0 && <>
          <span style={{ fontSize: 12, fontWeight: 600, marginLeft: 8 }}>{pickedShown.length} selected</span>
          <button className="small primary" disabled={!pickedShown.some(r => !r.sample_received)}
            onClick={() => mark('sample_received', pickedShown.map(r => r.id))}>✓ Sample Received ({pickedShown.filter(r => !r.sample_received).length})</button>
          <button className="small primary" disabled={!pickedShown.some(r => !r.parameters_ok)}
            onClick={() => mark('parameters_ok', pickedShown.map(r => r.id))}>✓ Parameters OK ({pickedShown.filter(r => !r.parameters_ok).length})</button>
          <button className="xs" onClick={() => setPicked(new Set())}>Clear</button>
        </>}
        <button className="small" onClick={() => load()} style={{ marginLeft: 'auto' }}>⟳</button>
      </div>

      <LabRefresh load={() => load(true)} enabled={busyIds.size === 0} />
      <div className="lab-table-wrap" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 10, overflow: 'auto' }}>
        {filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-tertiary)', fontSize: 14 }}>
            No pending requests.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1400 }}>
            <thead style={{ background: 'var(--bg-secondary)' }}>
              <tr>
                <th style={{ padding: '9px 8px', borderBottom: '1px solid var(--border-light)', width: 30 }}>
                  <input type="checkbox" checked={allPicked} title="Select all shown" style={{ width: 'auto', margin: 0, cursor: 'pointer' }}
                    onChange={e => setPicked(e.target.checked ? new Set(filtered.map(r => r.id)) : new Set())} />
                </th>
                {['Lab Request No','Indent No','Date','Unit','Party','Quality','Request Given By','Order Status','Branch','Light Source','Yarn Design','Shade/Pantone','Fastness','Fastness Remark','Other Remark','Issues','Sample Received','Parameters OK','Actions'].map(h => (
                  <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontSize: 10,
                    fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase',
                    letterSpacing: '0.05em', borderBottom: '1px solid var(--border-light)',
                    whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((r, i) => {
                const ind = indentById(r.indent_id)
                return (
                <tr key={r.id} style={{
                  background: i % 2 === 0 ? 'var(--bg-primary)' : 'var(--bg-secondary)',
                  borderBottom: '1px solid var(--border-light)' }}>
                  <td style={{ padding: '10px 8px' }}>
                    <input type="checkbox" checked={picked.has(r.id)} onChange={() => togglePick(r.id)} style={{ width: 'auto', margin: 0, cursor: 'pointer' }} />
                  </td>
                  <td style={{ ...td, fontWeight: 700, color: 'var(--accent)' }}>{r.id}</td>
                  <td style={td}>{r.indent_id || '-'}</td>
                  <td style={{ ...td, fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.created_at)}</td>
                  <td style={td}>{r.unit || '-'}</td>
                  <td style={{ ...td, fontWeight: 500 }}>{r.party || '-'}</td>
                  <td style={td}>{r.quality || '-'}</td>
                  <td style={td}>{ind?.request_given_by || '-'}</td>
                  <td style={td}>{ind?.order_status || '-'}</td>
                  <td style={td}>{ind?.branch || '-'}</td>
                  <td style={td}>{r.light_source === 'Other' ? (r.light_source_other || 'Other') : (r.light_source || '-')}</td>
                  <td style={td}>{r.yarn_design || '-'}</td>
                  <td style={td}>{r.shade_pantone || '-'}</td>
                  <td style={td}>{r.fastness_type || '-'}</td>
                  <td style={{ ...td, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.fastness_remark || '-'}</td>
                  <td style={{ ...td, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.other_remark || '-'}</td>
                  <td style={td}>
                    <span style={{ padding: '3px 9px', borderRadius: 4, fontSize: 11, fontWeight: 600,
                      background: openCount(r.id) > 0 ? 'var(--warning-light)' : 'var(--success-light)',
                      color: openCount(r.id) > 0 ? 'var(--warning)' : 'var(--success)' }}>
                      {openCount(r.id) > 0 ? `${openCount(r.id)} Open` : 'Clear'}
                    </span>
                    {openCount(r.id) > 0 && (
                      <div style={{ fontSize: 10, color: 'var(--warning)', marginTop: 3, whiteSpace: 'nowrap' }}
                        title="A request with an open issue does not move to Lab FMS">
                        {r.sample_received && r.parameters_ok ? '⚠ Waiting — solve issue' : 'Blocks move to FMS'}
                      </div>
                    )}
                  </td>
                  <td style={td}>
                    {r.sample_received ? (
                      <span title={r.sample_received_by ? `by ${r.sample_received_by}` : undefined} style={{ fontSize: 11, fontWeight: 700, color: 'var(--success)', opacity: busyIds.has(r.id) ? 0.6 : 1 }}>✓ {busyIds.has(r.id) ? 'saving…' : fmtDateTime(r.sample_received_at)}</span>
                    ) : (
                      myScope ? <span style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>Pending</span> : <button className="xs primary" onClick={() => markSampleReceived(r.id)}>Sample Received</button>
                    )}
                  </td>
                  <td style={td}>
                    {r.parameters_ok ? (
                      <span title={r.parameters_ok_by ? `by ${r.parameters_ok_by}` : undefined} style={{ fontSize: 11, fontWeight: 700, color: 'var(--success)', opacity: busyIds.has(r.id) ? 0.6 : 1 }}>✓ {busyIds.has(r.id) ? 'saving…' : fmtDateTime(r.parameters_ok_at)}</span>
                    ) : (
                      myScope ? <span style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>Pending</span> : <button className="xs primary" onClick={() => markParametersOk(r.id)}>Parameters OK</button>
                    )}
                  </td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button className="xs" onClick={() => setIssuesModal(r.id)}>Issues</button>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {issuesModal && (
        <IssuesModal requestId={issuesModal} onClose={() => setIssuesModal(null)}
          allIssues={issues} onToggle={toggleIssue}
          onAdd={(desc, pri) => addIssue(issuesModal, desc, pri)} />
      )}
    </div>
  )
}

const td: React.CSSProperties = { padding: '10px 12px', fontSize: 12, color: 'var(--text-primary)' }
