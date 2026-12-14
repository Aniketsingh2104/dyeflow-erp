'use client'
// New Lab look (pilot: Lab Requested, Lab FMS): the page header — title, one
// line of purpose, a few figures, the main buttons — and the Lab flow strip
// (Indent › Lab Requested › Lab FMS › Submitted › Lab dip sent › To party ›
// Approved) with live counts; a red dot = something late at that step.
// Counts: GET /api/lab?type=flow (a unit login gets its own), read once a minute.
import Link from 'next/link'
import { useEffect, useState } from 'react'
import Icon from './icons'

export type Kpi = { label: string; value: number | string; tone?: 'bad' | 'warn' | 'ok' }

let cache: { at: number; data: any } | null = null
const subs = new Set<(d: any) => void>()
async function loadFlow(force = false) {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.data
  const j = await fetch('/api/lab?type=flow', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
  if (j?.ok) { cache = { at: Date.now(), data: j.steps }; subs.forEach(f => f(j.steps)) }
  return cache?.data || null
}

export function LabFlow({ current }: { current: string }) {
  const [steps, setSteps] = useState<any[] | null>(cache?.data || null)
  useEffect(() => {
    subs.add(setSteps); loadFlow().then(d => d && setSteps(d))
    const t = setInterval(() => loadFlow(true), 60_000)
    return () => { subs.delete(setSteps); clearInterval(t) }
  }, [])
  if (!steps) return <div className="lab-flow lab-flow-empty" />
  return (
    <div className="lab-flow">
      {steps.map((s: any, i: number) => <span key={s.key} style={{ display: 'contents' }}>
        <Link href={s.page} className={`lab-flow-step${s.key === current ? ' cur' : ''}`} title={s.late ? `${s.late} late at this step` : s.title}>
          <span className="n">{s.count}</span><span className="t">{s.title}</span>{s.late > 0 && <span className="dot" />}
        </Link>
        {i < steps.length - 1 && <span className="lab-flow-arr"><Icon name="chev" size={15} /></span>}
      </span>)}
    </div>
  )
}

export default function LabHeader({ title, sub, kpis = [], actions, flow }: {
  title: string; sub?: string; kpis?: Kpi[]; actions?: React.ReactNode; flow?: string
}) {
  return <>
    <div className="lab-ph">
      <div className="lab-ph-ico"><Icon name="flask" size={21} /></div>
      <div style={{ minWidth: 0 }}>
        <h1>{title}</h1>
        {sub && <div className="lab-ph-sub">{sub}</div>}
        {kpis.length > 0 && <div className="lab-ph-kpis">{kpis.map(k => <span key={k.label} className={k.tone ? `t-${k.tone}` : ''}><b>{k.value}</b> {k.label}</span>)}</div>}
      </div>
      {actions && <div className="lab-ph-actions">{actions}</div>}
    </div>
    {flow && <LabFlow current={flow} />}
  </>
}

/** a small coloured label — the same 5 meanings on every Lab page */
export function Chip({ tone = 'neutral', icon, children, title }: { tone?: 'neutral' | 'info' | 'ok' | 'warn' | 'bad' | 'violet'; icon?: string; children: React.ReactNode; title?: string }) {
  return <span className={`lab-chip ${tone}`} title={title}>{icon && <Icon name={icon} size={12} />}{children}</span>
}
