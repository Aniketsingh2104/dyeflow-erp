'use client'
// With Issue = requests that have open issues
import { useEffect, useState, useCallback } from 'react'
import { labApi, labPost, StatCard, IssuesModal, fmtDateTime, genIssueId , ScopeTag, useMyScope, LabRefresh } from '../_shared'
import { RequestLink, IndentLink } from '../_panel'
import { useIsPhone } from '@/components/useIsPhone'
import LabBar, { useLabBar } from '@/components/LabBar'

export default function LabWithIssuePage() {
  const myScope = useMyScope()   // restricted login (unit / party / branch): Lab-only buttons hidden
  const [requests, setRequests] = useState<any[]>([])
  const [issues,   setIssues]   = useState<any[]>([])
  const [loading,  setLoading]  = useState(true)
  const [toast,    setToast]    = useState('')
  const [issuesModal, setIssuesModal] = useState<string|null>(null)

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  const phone = useIsPhone()   // E3: cards on a phone
  const bar = useLabBar('with-issue')
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [reqRes, issRes] = await Promise.all([
        labApi({ type: 'requests', view: 'issues' }),
        labApi({ type: 'issues' }),
      ])
      const allIssues = issRes.data || []
      setIssues(allIssues)
      // Only requests that have at least one open issue
      const withIssue = (reqRes.data || []).filter((r: any) =>
        allIssues.some((i: any) => i.request_id === r.id && !i.solved)
      )
      setRequests(withIssue)
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const openCount = (id: string) => issues.filter(i => i.request_id === id && !i.solved).length
  // replied = the unit / branch answered, Lab has to look
  const repliedCount = (id: string) => issues.filter(i => i.request_id === id && !i.solved && i.status === 'replied').length
  const shown = requests.slice().sort((a, b) => repliedCount(b.id) - repliedCount(a.id))

  const toggleIssue = async (id: string) => {
    await labPost({ action: 'toggle_issue', id, solved: !issues.find((i: any) => i.id === id)?.solved })
    load()
  }

  const addIssue = async (requestId: string, desc: string, priority: string) => {
    // the issue number is given by the server
    const r = await labPost({ action: 'create_issue', requestId, description: desc, priority })
    if (!r.ok) { alert('Issue NOT raised: ' + (r.error || 'Unknown error')); return }
    showToast(`✓ Issue ${r.id || ''} raised`)
    load()
  }

  // Only blank the page on the true first load; actions here call load()
  // again afterward, which would otherwise wipe the whole page every time.
  if (loading && requests.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>Loading…</div>
  )

  const view = bar.apply(shown)

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <ScopeTag />
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <StatCard label="With Open Issues" value={requests.length}                                                  color="var(--danger)" />
        <StatCard label="Total Open Issues" value={issues.filter(i=>!i.solved).length}                             color="var(--warning)" />
        <StatCard label="Replied — Lab to check" value={issues.filter(i=>!i.solved && i.status === 'replied').length} color="#B45309" />
      </div>

      {toast && (
        <div style={{ background: 'var(--success-light)', color: 'var(--success)',
          border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px',
          marginBottom: 10, fontSize: 13, fontWeight: 600 }}>{toast}</div>
      )}

      <LabBar bar={bar} view={view} name="Lab With Issue" />
      <LabRefresh load={() => load(true)} />
      <div className="lab-table-wrap" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 10, overflow: 'auto' }}>
        {requests.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 48, color: 'var(--success)', fontSize: 15, fontWeight: 600 }}>
            ✓ No open issues right now.
          </div>
        ) : phone ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 8 }}>
            {view.rows.map(r => (
              <div key={r.id} onClick={() => setIssuesModal(r.id)} style={{ border: '1px solid var(--border-light)', borderRadius: 10, padding: 10, background: 'var(--bg-primary)', cursor: 'pointer' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <b style={{ fontSize: 14 }}><RequestLink id={r.id} color="var(--danger)" /></b>
                  <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.created_at)}</span>
                  <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 700, color: r.confirmed ? 'var(--success)' : 'var(--warning)' }}>{r.confirmed ? 'In FMS' : 'Pending'}</span>
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, margin: '4px 0 2px' }}>{r.party || '-'}</div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{r.unit || '-'} · {r.shade_pantone || '-'}</div>
                <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center' }}>
                  <span style={{ padding: '3px 9px', borderRadius: 4, fontSize: 12, fontWeight: 700, background: 'var(--danger-light)', color: 'var(--danger)' }}>{openCount(r.id)} Open</span>
                  {repliedCount(r.id) > 0 && <span style={{ padding: '3px 9px', borderRadius: 4, fontSize: 12, fontWeight: 700, background: '#FEF3C7', color: '#92400E' }}>🟡 {repliedCount(r.id)} replied</span>}
                  <button className="small danger" style={{ marginLeft: 'auto' }} onClick={e => { e.stopPropagation(); setIssuesModal(r.id) }}>Open issues ›</button>
                </div>
              </div>))}
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 700 }}>
            <thead style={{ background: 'var(--bg-secondary)' }}>
              <tr>
                {['Request No','Date','Unit','Party','Shade/Pantone','Open Issues','Status','Actions'].map(h => (
                  <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontSize: 10,
                    fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase',
                    letterSpacing: '0.05em', borderBottom: '1px solid var(--border-light)', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((r, i) => (
                <tr key={r.id} style={{
                  background: i % 2 === 0 ? 'var(--bg-primary)' : 'var(--bg-secondary)',
                  borderBottom: '1px solid var(--border-light)' }}>
                  <td style={td}><RequestLink id={r.id} color="var(--danger)" /></td>
                  <td style={{ ...td, fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.created_at)}</td>
                  <td style={td}>{r.unit || '-'}</td>
                  <td style={{ ...td, fontWeight: 500 }}>{r.party || '-'}</td>
                  <td style={td}>{r.shade_pantone || '-'}</td>
                  <td style={td}>
                    <span style={{ padding: '3px 9px', borderRadius: 4, fontSize: 12, fontWeight: 700,
                      background: 'var(--danger-light)', color: 'var(--danger)' }}>
                      {openCount(r.id)} Open
                    </span>
                    {repliedCount(r.id) > 0 && (
                      <span style={{ marginLeft: 6, padding: '3px 9px', borderRadius: 4, fontSize: 11, fontWeight: 700, background: '#FEF3C7', color: '#92400E' }}>
                        🟡 {repliedCount(r.id)} replied
                      </span>
                    )}
                  </td>
                  <td style={td}>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 9px', borderRadius: 4,
                      background: r.confirmed ? 'var(--success-light)' : 'var(--warning-light)',
                      color: r.confirmed ? 'var(--success)' : 'var(--warning)' }}>
                      {r.confirmed ? 'In FMS' : 'Pending'}
                    </span>
                  </td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button className="xs danger" onClick={() => setIssuesModal(r.id)}>View Issues</button>
                  </td>
                </tr>
              ))}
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
