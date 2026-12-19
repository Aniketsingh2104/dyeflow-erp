'use client'
// InHouse Recheck - requests sent back for internal recheck
import { useEffect, useState, useCallback } from 'react'
import { labApi, labPost, fmtDateTime, LabRefresh } from '../_shared'
import LabHeader from '@/components/lab/LabHeader'
import { RequestLink, IndentLink } from '../_panel'
import LabBar, { useLabBar } from '@/components/LabBar'
import SupervisorRechecks from '@/components/SupervisorRechecks'

export default function InhouseRecheckPage() {
  const [requests, setRequests] = useState<any[]>([])
  const [loading,  setLoading]  = useState(true)
  const [toast,    setToast]    = useState('')
  const [saving,   setSaving]   = useState(false)

  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  const bar = useLabBar('inhouse')
  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const res = await labApi({ type: 'requests', recheck: '1' })
      // InHouse recheck = is_recheck + confirmed
      if (res.ok) setRequests((res.data || []).filter((r: any) => r.is_recheck && r.confirmed))
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  // Only blank the page on the true first load; actions here call load()
  // again afterward, which would otherwise wipe the whole page every time.
  if (loading && requests.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>Loading…</div>
  )

  const view = bar.apply(requests)

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <LabHeader title="InHouse Recheck" />
      <LabBar bar={bar} view={view} name="InHouse Recheck" />
      <LabRefresh load={() => load(true)} />
      {/* rechecks a supervisor asked for on an order (tick on the supervisor page) */}
      <SupervisorRechecks kind="lab" />
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Lab recheck requests</div>
      <div className="lab-table-wrap" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 10, overflow: 'auto' }}>
        {requests.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-tertiary)', fontSize: 14 }}>
            No inhouse recheck requests.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 800 }}>
            <thead style={{ background: 'var(--bg-secondary)' }}>
              <tr>
                {['Recheck No','Linked Request','Date','Unit','Party','Shade/Pantone','Chart No','DE Value','Remark'].map(h => (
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
                  <td style={td}><RequestLink id={r.id} color="var(--purple)" /></td>
                  <td style={td}>{r.recheck_from_request_id || '-'}</td>
                  <td style={{ ...td, fontSize: 11, color: 'var(--text-tertiary)' }}>{fmtDateTime(r.confirmed_at)}</td>
                  <td style={td}>{r.unit || '-'}</td>
                  <td style={{ ...td, fontWeight: 500 }}>{r.party || '-'}</td>
                  <td style={td}>{r.shade_pantone || '-'}</td>
                  <td style={td}>{r.fms_data?.chartNumber || '-'}</td>
                  <td style={td}>{r.fms_data?.deValue || '-'}</td>
                  <td style={td}>{r.fms_data?.remark || r.recheck_remark || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

const td: React.CSSProperties = { padding: '10px 12px', fontSize: 12, color: 'var(--text-primary)' }
