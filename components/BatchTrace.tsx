'use client'
// Batch Trace — find a batch (batch code, Sub Prod No., order no., lot no., lab no.,
// challan) and see its whole journey. Everything comes from one call:
// GET /api/batches/trace?q=… (lib/batchTrace.ts) → { batch … } or { matches: [...] }.
// Read-only (except Sub Prod No.): marking stays on the FMS and machine sheets.
import React, { useCallback, useEffect, useState } from 'react'
import { usePermission } from '@/lib/permissions'
import { SubProdEdit } from '@/components/SubProd'

const p2 = (n: number) => String(n).padStart(2, '0')
const dmy = (s?: string | null) => { if (!s) return '—'; const t = String(s); const d = new Date(t.length === 10 ? t + 'T00:00:00' : t); return isNaN(+d) ? t : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}` }
const dmyhm = (s?: string | null) => { if (!s) return '—'; const d = new Date(s); return isNaN(+d) ? String(s) : `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}` }
const dur = (from?: string | null, to?: string | null) => {
  if (!from) return '—'
  const ms = (to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()
  if (!isFinite(ms) || ms < 0) return '—'
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24)
  return d > 0 ? `${d} d ${h % 24} h` : h > 0 ? `${h} h ${m % 60} min` : `${Math.max(1, m)} min`
}
const STG: Record<string, [string, string]> = {
  done: ['ok', '✓ Done'], here: ['run', 'Here now'], pending: ['grey', 'Pending'], faulty: ['bad', 'Faulty'], fob: ['fob', 'FOB'],
  'in-process': ['run', 'In process'], hold: ['wait', 'On hold'], repairing: ['wait', 'Repairing'], reprocessed: ['grey', '⟳ Reprocessed'],
  'written-off': ['grey', 'Written off'], notstarted: ['grey', 'Not started'],
}
const Chip = ({ s }: { s: string }) => { const [c, l] = STG[s] || ['grey', s || '—']; return <span className={`spl-stg ${c}`}>{l}</span> }
const card: React.CSSProperties = { background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 12, padding: '14px 16px', marginBottom: 12 }
const H = ({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) =>
  <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}><span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>{children}</span>
    {right && <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--text-tertiary)' }}>{right}</span>}</div>
const go = (q: string) => { window.location.href = `/batches/${encodeURIComponent(q.trim())}` }

export default function BatchTrace({ q }: { q: string }) {
  const sp = usePermission(['/orders', '/supervisor', '/split-order', '/splitted-orders'])
  const [d, setD] = useState<any>(null)
  const [loading, setLoading] = useState(!!q)
  const [search, setSearch] = useState('')
  const load = useCallback(async () => {
    if (!q) return
    setLoading(true)
    const res = await fetch(`/api/batches/trace?q=${encodeURIComponent(q)}`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    setD(res); setLoading(false)
  }, [q])
  useEffect(() => { load() }, [load])

  const b = d?.batch, o = d?.order || {}
  const steps: any[] = d?.steps || []
  const nDone = steps.filter(s => s.status === 'done').length
  const cur = steps.find(s => s.status === 'here')
  const status = !b ? '' : d.held ? 'hold' : b.is_faulty && !['reprocessed', 'written-off', 'done'].includes(b.status) ? 'faulty' : b.status === 'pending' ? 'notstarted' : b.status
  const colorOf = (s: any) => s.status === 'done' ? '#16A34A' : s.status === 'here' ? '#2563EB' : s.status === 'faulty' ? '#DC2626' : s.status === 'fob' ? '#7C3AED' : '#CBD5E1'

  return (
    <div className="content" style={{ padding: '12px 20px 20px' }}>
      {/* header: same strip as the record pages */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 42, height: 42, padding: '0 8px', borderRadius: 10, background: '#0369A1', color: '#fff', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>BT</div>
        <div>
          <div style={{ fontSize: 19, fontWeight: 800 }}>Batch Trace{b ? <> · <span style={{ color: '#0369A1' }}>{b.batch_id}</span></> : ''}</div>
          <div className="ord-tiny" style={{ fontSize: 12 }}>{b ? <>Order <a href={`/orders?q=${encodeURIComponent(o.order_number || '')}`} style={{ fontWeight: 700, color: 'inherit' }}>{o.order_number}</a> · {o.sub_party || o.party} · {o.article} · {o.color}</> : 'Find a batch and see its whole journey'}</div>
        </div>
        {b && <div style={{ display: 'flex', marginLeft: 10 }}>
          {([['Status', <Chip key="s" s={status} />], ['Now at', b.status === 'done' ? 'Finished' : cur ? cur.name : b.status === 'pending' ? 'First Process' : '—'],
            ['Steps done', `${nDone} of ${steps.length}`], ['Planned dispatch', dmy(d.plannedDispatch)]] as [string, React.ReactNode][]).map(([l, v]) => (
            <div key={l} style={{ padding: '0 16px', borderLeft: '1px solid var(--border-light)' }}>
              <b style={{ fontSize: 15, display: 'block', minHeight: 24 }}>{v}</b>
              <span style={{ fontSize: 10, color: 'var(--text-tertiary)', letterSpacing: '.05em', textTransform: 'uppercase' }}>{l}</span>
            </div>))}
        </div>}
        <form onSubmit={e => { e.preventDefault(); if (search.trim()) go(search) }} style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <input className="ord-search" autoFocus={!q} value={search} onChange={e => setSearch(e.target.value)} placeholder="Batch, Sub Prod No., order, lot, lab no., challan…" style={{ width: 300 }} />
          <button className="ord-btn" type="submit">🔍 Trace</button>
        </form>
      </div>

      {!q ? <div style={{ ...card, textAlign: 'center', padding: 50, color: 'var(--text-tertiary)' }}>Type a batch code, Sub Prod No., order no., lot no., lab no. or challan no. and press Enter.<br />The full list of batches is on <a href="/splitted-orders">Splitted Orders</a>.</div>
      : loading ? <div style={{ ...card, textAlign: 'center', padding: 50, color: 'var(--text-tertiary)' }}>Loading {q}…</div>
      : !d?.ok ? <div style={{ ...card, textAlign: 'center', padding: 50, color: '#B91C1C' }}>{d?.error || 'Not found'}</div>
      : d.matches ? (
        <div style={card}>
          <H right={`${d.matches.length}${d.more ? '+' : ''} batches`}>Batches matching “{q}”</H>
          <table className="ord-grid mc-grid" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
            <thead><tr className="h"><th>Batch</th><th>Sub Prod No.</th><th>Order</th><th>Party</th><th>Article · Colour</th><th>Lot · Lab No.</th><th className="num">Kg</th><th>Status</th><th>Now at</th></tr></thead>
            <tbody>{d.matches.map((m: any, i: number) => (
              <tr key={m.batch_id} className={i % 2 ? 'odd' : ''} style={{ cursor: 'pointer' }} onClick={() => go(m.batch_id)}>
                <td><a href={`/batches/${encodeURIComponent(m.batch_id)}`} style={{ fontWeight: 700 }}>{m.batch_id}</a></td><td>{m.sub_prod_no || '—'}</td><td>{m.order_number}</td><td>{m.party}</td>
                <td>{m.article} · {m.color}</td><td>{[m.lot_no, m.lab_no].filter(Boolean).join(' · ') || '—'}</td><td className="num">{m.kg}</td><td><Chip s={m.status === 'pending' ? 'notstarted' : m.status} /></td><td>{m.now || '—'}</td>
              </tr>))}</tbody>
          </table>
          {d.more && <div className="ord-tiny" style={{ marginTop: 8 }}>Showing the first {d.matches.length} — type more to narrow it down, or use Splitted Orders for the full list.</div>}
        </div>
      ) : (<>
        {d.held && <div style={{ background: '#FEF3C7', border: '1px solid #FCD34D', color: '#92400E', borderRadius: 8, padding: '8px 12px', marginBottom: 12, fontSize: 12.5 }}>⏸ <b>On hold</b>{o.hold_reason ? ` — ${o.hold_reason}` : ''} · nothing can be marked on it until the hold is taken off</div>}
        {b.status === 'reprocessed' && b.reprocessed_to && <div style={{ background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 12px', marginBottom: 12, fontSize: 12.5 }}>⟳ This batch stopped here — its fabric continues as <a href={`/batches/${encodeURIComponent(b.reprocessed_to)}`} style={{ fontWeight: 700 }}>{b.reprocessed_to}</a></div>}

        {/* facts */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginBottom: 12 }}>
          {([['Sub Prod No.', <SubProdEdit key="sp" batchId={b.id} value={b.sub_prod_no} canEdit={sp.canEdit} onSaved={(v: string | null) => setD((x: any) => ({ ...x, batch: { ...x.batch, sub_prod_no: v } }))} />, ''],
            ['Party', o.sub_party || o.party || '—', o.sub_party ? o.party : ''], ['Article · Colour', o.article || '—', o.color || ''],
            ['Lot · Challan', o.lot_no || '—', o.challan_no || ''], ['Lab No.', o.lab_no || '—', ''],
            ['Quantity', `${b.kg} kg`, [b.taka ? `${b.taka} taka` : '', b.mtr ? `${b.mtr} m` : '', o.qty_kg ? `order ${o.qty_kg} kg` : ''].filter(Boolean).join(' · ')],
            ['Supervisor', o.supervisor || '—', ''], ['Delivery', dmy(o.delivery_date), `made ${dmy(b.created_at)}`]] as [string, React.ReactNode, string][]).map(([l, v, sub]) => (
            <div key={l} style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '9px 12px', minWidth: 0 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', letterSpacing: '.05em', textTransform: 'uppercase' }}>{l}</div>
              <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={typeof v === 'string' ? v : undefined}>{v}</div>
              {sub && <div className="ord-tiny" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</div>}
            </div>))}
        </div>

        {/* journey: step bar + table */}
        <div style={card}>
          <H right="planned dates from the Date Calculator · India dates">Journey</H>
          {!steps.length ? <div className="ord-tiny">No route set for this batch.</div> : <>
            <div style={{ display: 'flex', alignItems: 'flex-start', margin: '4px 0 16px', overflowX: 'auto' }}>
              {steps.map((s, i) => (
                <div key={s.code} style={{ flex: 1, minWidth: 90, textAlign: 'center', position: 'relative' }}>
                  {i > 0 && <div style={{ position: 'absolute', top: 13, left: '-50%', width: '100%', height: 3, background: steps[i - 1].status === 'done' ? '#16A34A' : '#E2E8F0' }} />}
                  <div style={{ position: 'relative', width: 28, height: 28, borderRadius: '50%', margin: '0 auto', background: s.status === 'pending' ? 'var(--bg-primary)' : colorOf(s), border: `3px solid ${colorOf(s)}`,
                    color: s.status === 'pending' ? '#94A3B8' : '#fff', fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: s.status === 'here' ? '0 0 0 4px rgba(37,99,235,.18)' : undefined }}>
                    {s.status === 'done' ? '✓' : s.status === 'faulty' ? '!' : i + 1}</div>
                  <div style={{ fontSize: 12, fontWeight: s.status === 'here' ? 800 : 600, marginTop: 5, color: s.status === 'pending' ? 'var(--text-tertiary)' : undefined }}>{s.name}</div>
                  <div className="ord-tiny">{s.doneAt ? dmyhm(s.doneAt) : s.status === 'here' ? `here ${dur(s.enter)}` : s.planned ? `plan ${dmy(s.planned).slice(0, 5)}` : ''}</div>
                </div>))}
            </div>
            <table className="ord-grid mc-grid" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
              <thead><tr className="h"><th style={{ width: 34 }}>#</th><th>Process</th><th>Status</th><th>Machine · No.</th><th>Planned</th><th>Arrived</th><th>Done</th><th>Time there</th><th>On time</th></tr></thead>
              <tbody>{steps.map((s, i) => (
                <tr key={s.code} className={i % 2 ? 'odd' : ''} style={s.status === 'here' ? { background: 'rgba(37,99,235,.06)' } : undefined}>
                  <td>{i + 1}</td>
                  <td><a href={`/fms/${encodeURIComponent(s.code)}`} style={{ fontWeight: 700 }}>{s.name}</a> <span className="ord-tiny">{s.code}</span></td>
                  <td><Chip s={s.status} /></td>
                  <td>{s.machine ? <><a href={`/machines/${s.machine.id}`}>{s.machine.name}</a>{s.no ? <b> · #{s.no}</b> : <span className="ord-tiny"> · no number</span>}</> : <span className="ord-nil">—</span>}</td>
                  <td>{s.planned ? dmy(s.planned) : s.status === 'done' ? <span className="ord-nil">—</span> : <span style={{ color: '#B45309', fontWeight: 600 }} title="Done / Faulty / FOB are locked on the FMS sheet until the Date Calculator gives a date">🔒 no date</span>}</td>
                  <td>{dmyhm(s.enter)}</td><td>{dmyhm(s.doneAt)}</td>
                  <td>{s.enter ? dur(s.enter, s.doneAt) : '—'}</td>
                  <td>{s.late == null ? '' : s.late ? <b style={{ color: '#B91C1C' }}>Late{s.lateDays ? ` · ${s.lateDays} d` : ''}</b> : <b style={{ color: '#15803D' }}>On time</b>}</td>
                </tr>))}</tbody>
            </table></>}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 12 }}>
          {/* faulty / FOB / repairs + related batches */}
          <div style={{ ...card, marginBottom: 0 }}>
            <H>Faulty · FOB · Repairs</H>
            {!(d.events || []).length && <div className="ord-tiny">Nothing recorded for this batch.</div>}
            {(d.events || []).map((e: any, i: number) => (
              <a key={i} href={e.href} style={{ display: 'block', textDecoration: 'none', color: 'inherit', borderLeft: `3px solid ${e.kind === 'faulty' ? '#DC2626' : e.kind === 'fob' ? '#7C3AED' : '#D97706'}`, padding: '5px 10px', marginBottom: 7, background: 'var(--bg-secondary)', borderRadius: 6 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>{e.title}</div><div className="ord-tiny">{dmyhm(e.at)} · {e.sub}</div></a>))}
            <div style={{ height: 10 }} />
            <H right={`order ${o.order_number || ''}`}>Other batches of this order</H>
            {!(d.others || []).length && <div className="ord-tiny">This is the order&apos;s only batch.</div>}
            {(d.others || []).map((x: any) => (
              <a key={x.batch_id} href={`/batches/${encodeURIComponent(x.batch_id)}`} style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit', padding: '5px 2px', borderBottom: '1px solid var(--border-light)', fontSize: 12.5 }}>
                <b style={{ color: '#0369A1' }}>{x.batch_id}</b>{x.rel && <span className="ord-tiny">{x.rel}</span>}
                <span style={{ marginLeft: 'auto' }}>{x.kg} kg</span><Chip s={x.status === 'pending' ? 'notstarted' : x.status} /><span className="ord-tiny" style={{ minWidth: 70, textAlign: 'right' }}>{x.now || ''}</span></a>))}
          </div>
          {/* history */}
          <div style={{ ...card, marginBottom: 0 }}>
            <H right="from the Audit Log">History</H>
            {!(d.history || []).length && <div className="ord-tiny">No recorded actions yet.</div>}
            {(d.history || []).map((h: any, i: number) => (
              <div key={i} style={{ display: 'flex', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--border-light)', fontSize: 12.5 }}>
                <span style={{ width: 86, flexShrink: 0, color: 'var(--text-tertiary)' }}>{dmyhm(h.at)}</span>
                <span style={{ flex: 1 }}><b>{h.label}</b>{h.text ? <span style={{ color: 'var(--text-secondary)' }}> · {h.text}</span> : ''}</span>
                <span className="ord-tiny" style={{ flexShrink: 0 }}>{h.by || ''}</span>
              </div>))}
          </div>
        </div>
      </>)}
    </div>
  )
}
