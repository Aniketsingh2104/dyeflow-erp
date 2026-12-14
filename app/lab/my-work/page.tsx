'use client'
// My work today (E5): what is waiting on the signed-in person right now.
// Lab: each step that waits on Lab, late ones first. Unit / branch login:
// issues to answer, lab dips to confirm, recent decisions. Each block opens its page.
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { RequestLink } from '../_panel'
import { LabRefresh } from '../_shared'
import LabHelp from '../_help'

const when = (v: any) => v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

export default function MyWorkPage() {
  const [d, setD] = useState<any>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const load = useCallback(() => fetch('/api/lab?type=mywork', { cache: 'no-store' }).then(r => r.json())
    .then(j => { if (j.ok) { setD(j); setErr('') } else setErr(j.error || 'Could not load') }).catch(() => setErr('Network error')), [])
  useEffect(() => { load() }, [load])
  if (err && !d) return <div className="content"><div style={{ color: '#991B1B', padding: 20 }}>⚠ {err}</div></div>
  if (!d) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-tertiary)' }}>Loading…</div>
  const total = d.groups.reduce((s: number, g: any) => s + g.items.length, 0)
  const late = d.groups.reduce((s: number, g: any) => s + g.items.filter((i: any) => i.late).length, 0)
  return (
    <div className="content" style={{ padding: '16px 20px', maxWidth: 900 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ fontSize: 20, fontWeight: 800 }}>🗂 My work today</div>
        <span style={{ marginLeft: 'auto' }}><LabHelp page="my-work" /></span>
      </div>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '2px 0 10px' }}>
        {total === 0 ? '✓ Nothing is waiting on you right now.' : `${total} thing${total === 1 ? '' : 's'} waiting on you${late ? ` — ${late} late` : ''}.`}
        {' '}In Lab now: {d.stages.requested} on Lab Requested · {d.stages.fms} in Lab FMS · {d.stages.submitted} lab dips made, waiting for approval.
      </div>
      <LabRefresh load={load} />
      {d.groups.map((g: any) => {
        const lateN = g.items.filter((i: any) => i.late).length
        const show = open[g.key] ? g.items : g.items.slice(0, 6)
        return (
          <div key={g.key} style={{ background: 'var(--bg-primary)', border: `1px solid ${lateN ? '#FCA5A5' : 'var(--border-light)'}`, borderRadius: 10, padding: 12, marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 22, fontWeight: 800, minWidth: 34 }}>{g.items.length}</span>
              <b style={{ fontSize: 14 }}>{g.title}</b>
              {lateN > 0 && <span style={{ fontSize: 11, fontWeight: 800, color: '#B91C1C', background: '#FEE2E2', padding: '2px 8px', borderRadius: 10 }}>{lateN} late</span>}
              <Link href={g.page} style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 700 }}>Open page ›</Link>
            </div>
            <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
              {show.map((i: any, k: number) => i ? <div key={k} style={{ fontSize: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <RequestLink id={i.id} />
                <span>{[i.party, i.shade].filter(Boolean).join(' · ')}</span>
                {i.note && <span style={{ color: 'var(--text-tertiary)' }}>{i.note}</span>}
                {i.planned && <span style={{ marginLeft: 'auto', color: i.late ? '#B91C1C' : 'var(--text-tertiary)', fontWeight: i.late ? 700 : 400 }}>{i.late ? 'late · was due ' : 'due '}{when(i.planned)}</span>}
              </div> : null)}
              {g.items.length > 6 && <button className="xs" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => setOpen(o => ({ ...o, [g.key]: !o[g.key] }))}>{open[g.key] ? 'Show less' : `Show all ${g.items.length}`}</button>}
            </div>
          </div>)
      })}
    </div>
  )
}
