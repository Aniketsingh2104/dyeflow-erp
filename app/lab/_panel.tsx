'use client'
// Request panel: click a request number (or indent number) on any Lab page →
// a side panel with everything about it: details, a timeline of every step
// with date, user and delay against plan, issues with their messages, the
// recheck chain and the PC remark. Read-only — the work stays on the pages.
//   <RequestLink id="LR-0142" />   <IndentLink id="LAB-IND-012" />
// The panel itself (<LabPanelHost />) is mounted once for every page in components/DbProvider.tsx.
import { useEffect, useState } from 'react'
import { plannedDates, workDaysFrom, currentTask } from '@/lib/labPlan'

const EV = 'dyeflow-lab-panel'
const open = (kind: 'request' | 'indent', id: string) => window.dispatchEvent(new CustomEvent(EV, { detail: { kind, id } }))

export function RequestLink({ id, color }: { id?: string | null; color?: string }) {
  if (!id) return <>-</>
  return <span role="button" tabIndex={0} title="Open the full history of this request" onClick={e => { e.stopPropagation(); open('request', id) }}
    onKeyDown={e => { if (e.key === 'Enter') open('request', id) }}
    style={{ cursor: 'pointer', color: color || 'var(--accent)', fontWeight: 700, textDecoration: 'underline dotted', textUnderlineOffset: 3 }}>{id}</span>
}
export function IndentLink({ id }: { id?: string | null }) {
  if (!id) return <>-</>
  return <span role="button" tabIndex={0} title="Open this indent with all its requests" onClick={e => { e.stopPropagation(); open('indent', id) }}
    onKeyDown={e => { if (e.key === 'Enter') open('indent', id) }}
    style={{ cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: 3 }}>{id}</span>
}

const fmt = (v: any) => { if (!v) return ''; const d = new Date(v); return isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) }
const fmtD = (v: any) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : fmt(v) }
const span = (ms: number) => { const h = Math.round(Math.abs(ms) / 3600000); return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h` }
const labImg = (p: string) => `/api/lab/image?path=${encodeURIComponent(p)}`

type Step = { label: string; at?: any; by?: any; planned?: Date | null; note?: string; skip?: boolean }

export function LabPanelHost() {
  const [cur, setCur] = useState<{ kind: 'request' | 'indent'; id: string } | null>(null)
  const [back, setBack] = useState<{ kind: 'request' | 'indent'; id: string }[]>([])
  const [data, setData] = useState<any>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent).detail; setBack([]); setCur(d) }
    window.addEventListener(EV, h)
    // ?open=LR-0142 / ?open=LAB-IND-012 in the address (links from Data Health) opens it straight away
    try {
      const o = new URLSearchParams(window.location.search).get('open')
      if (o && /^(LR-|LAB-IND-)/.test(o)) setCur({ kind: o.startsWith('LAB-IND-') ? 'indent' : 'request', id: o })
    } catch {}
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setCur(null) }
    window.addEventListener('keydown', k)
    return () => { window.removeEventListener(EV, h); window.removeEventListener('keydown', k) }
  }, [])
  useEffect(() => {
    if (!cur) return
    let live = true
    setData(null); setErr('')
    fetch(`/api/lab?type=${cur.kind === 'request' ? 'request_detail' : 'indent_detail'}&id=${encodeURIComponent(cur.id)}`, { cache: 'no-store' })
      .then(r => r.json()).then(j => { if (!live) return; if (j.ok) setData(j); else setErr(j.error || 'Could not load') })
      .catch(() => live && setErr('Network error'))
    return () => { live = false }
  }, [cur])
  if (!cur) return null
  const go = (kind: 'request' | 'indent', id: string) => { setBack(b => [...b, cur]); setCur({ kind, id }) }
  const goBack = () => { const b = [...back]; const p = b.pop(); setBack(b); if (p) setCur(p) }

  return (
    <div data-no-autorefresh onClick={() => setCur(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.25)', zIndex: 1200 }}>
      <aside onClick={e => e.stopPropagation()} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 'min(520px, 100vw)', background: 'var(--bg-primary)',
        boxShadow: '-8px 0 24px rgba(0,0,0,0.15)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderBottom: '1px solid var(--border-light)' }}>
          {back.length > 0 && <button className="xs" onClick={goBack}>‹ Back</button>}
          <span style={{ fontSize: 15, fontWeight: 800 }}>{cur.id}</span>
          <button className="small" style={{ marginLeft: 'auto' }} onClick={() => setCur(null)}>✕</button>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: '12px 16px 24px' }}>
          {err ? <div style={{ color: '#991B1B', fontSize: 13 }}>⚠ {err}</div>
            : !data ? <div style={{ color: 'var(--text-tertiary)', fontSize: 13 }}>Loading…</div>
            : cur.kind === 'indent' ? <IndentBody d={data} go={go} /> : <RequestBody d={data} go={go} />}
        </div>
      </aside>
    </div>
  )
}

const H = ({ children }: { children: React.ReactNode }) => <div style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-tertiary)', margin: '16px 0 6px' }}>{children}</div>
function Facts({ rows }: { rows: [string, any][] }) {
  return <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '4px 10px', fontSize: 12 }}>
    {rows.filter(([, v]) => v !== undefined).flatMap(([k, v]) => [<div key={k + 'k'} style={{ color: 'var(--text-tertiary)' }}>{k}</div>, <div key={k + 'v'} style={{ fontWeight: 600, wordBreak: 'break-word' }}>{v || '-'}</div>])}
  </div>
}

function RequestBody({ d, go }: { d: any; go: (k: 'request' | 'indent', id: string) => void }) {
  const r = d.request, ind = d.indent, fd = r.fms_data || {}
  const wd = workDaysFrom(d.workdays)
  const pl = plannedDates(r, d.settings || {}, wd)
  const now = Date.now()
  const openIssues = (d.issues || []).filter((i: any) => !i.solved)
  const task = currentTask(r, openIssues, d.settings || {}, wd)
  const decision = fd.labDecision === 'approved' ? `Approved — Lab No ${fd.approvedLabNumber || '-'}`
    : fd.labDecision === 'rejected' ? `Rejected — ${fd.rejectionAction === 'redevelop' ? 'redevelop' : 'cancelled'}` : ''
  const steps: Step[] = [
    { label: 'Request made', at: r.created_at, by: r.created_by },
    ...(r.is_recheck ? [{ label: 'Recheck — straight to Lab FMS', at: r.confirmed_at, by: r.confirmed_by, note: r.recheck_remark || undefined }] : [
      { label: 'Sample Received', at: r.sample_received_at, by: r.sample_received_by },
      { label: 'Parameters OK', at: r.parameters_ok_at, by: r.parameters_ok_by },
      { label: 'Moved to Lab FMS', at: r.confirmed ? r.confirmed_at : null, by: r.confirmed_by },
    ]),
    { label: `Fabric Required: ${fd.fabricRequired || 'not chosen'}${fd.fabricRequiredSupervisor ? ' · ' + fd.fabricRequiredSupervisor : ''}`, by: fd.fabricRequiredBy, skip: !r.confirmed },
    { label: 'Greige fabric received', at: fd.fabricReceivedAt, by: fd.fabricReceivedBy, planned: pl.fabric, skip: fd.fabricRequired !== 'Yes' },
    { label: 'Chart No + Delivery Date', at: fd.chartNumber && fd.deliveryDate ? fd.deliveryDateEnteredAt : null, by: fd.deliveryDateBy || fd.chartNumberBy, planned: r.confirmed ? pl.delivery : null,
      note: [fd.chartNumber && `Chart ${fd.chartNumber}`, fd.deliveryDate && `Delivery ${fmtD(fd.deliveryDate)}`].filter(Boolean).join(' · ') || undefined, skip: !r.confirmed },
    { label: '1st Submission', at: fd.firstSubmissionAt, by: fd.firstSubmissionBy, planned: pl.submission, note: (fd.labNumbers || []).length ? `Lab No ${(fd.labNumbers || []).join(', ')}` : undefined, skip: !r.confirmed },
    { label: r._dispatch ? `Lab dip sent — ${r._dispatch.id}` : 'Lab dip sent', at: r._dispatch?.sent_at, by: r._dispatch?.sent_by, planned: pl.sent,
      note: r._dispatch ? [r._dispatch.mode, r._dispatch.courier, r._dispatch.docket_no && `Docket ${r._dispatch.docket_no}`, r._dispatch.sent_to_name && `to ${r._dispatch.sent_to_name}`].filter(Boolean).join(' · ') : undefined,
      skip: !fd.firstSubmissionAt || (!r._dispatch && !('dispatch_id' in r)) || (!r._dispatch && !!fd.labDecision) },
    { label: 'Received by branch', at: r._dispatch?.received_at, by: r._dispatch?.received_by, planned: pl.received,
      note: r._dispatch?.received_via === 'link' ? 'tapped on the link' : r._dispatch?.received_via === 'erp' ? 'marked in the ERP' : undefined, skip: !r._dispatch },
    { label: r._party ? `Dispatched to party — ${r._party.id}` : 'Dispatched to party', at: r._party?.dispatched_at, by: r._party?.created_by, planned: pl.toParty,
      note: r._party ? [r._party.mode, r._party.courier, r._party.docket_no && `Docket ${r._party.docket_no}`, r._party.contact_person && `to ${r._party.contact_person}`].filter(Boolean).join(' · ') : undefined,
      skip: !r._dispatch?.received_at && !r._party },
    { label: decision || 'Approve / Reject', at: fd.labDecisionAt || (fd.labDecision ? fd.labApprovalAt : null), by: fd.labDecisionBy || fd.labApprovalBy, planned: pl.approval, skip: !r.confirmed },
    { label: 'Recipe', at: fd.recipeAt || ((fd.recipe || []).length ? true : null), by: fd.recipeBy, note: (fd.recipe || []).length ? `${fd.recipe.length} item(s)` : undefined, skip: fd.labDecision !== 'approved' },
    { label: `Cancelled${r.cancel_reason ? ' — ' + r.cancel_reason : ''}`, at: r.cancelled_at, by: r.cancelled_by, note: r.cancel_note || undefined, skip: !r.cancelled },
  ].filter(s => !s.skip)
  const firstOpen = steps.findIndex(s => !s.at)

  return <>
    {task && <div style={{ background: now > task.planned.getTime() ? '#FEE2E2' : '#EFF6FF', color: now > task.planned.getTime() ? '#991B1B' : '#1D4ED8', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600 }}>
      Now: {task.stage} · waiting on {task.waitingOn} · planned {fmt(task.planned)}
      {now > task.planned.getTime() ? ` · ${span(now - task.planned.getTime())} late` : ` · ${span(task.planned.getTime() - now)} left`}
      {' · '}<a href={task.page} style={{ color: 'inherit' }}>open page</a>
    </div>}
    {r.cancelled && <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 700, marginTop: 6 }}>✕ Cancelled</div>}
    <div style={{ marginTop: 8 }}><a href={`/lab/cards?ids=${encodeURIComponent(r.id)}`} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>🖨 Print lab dip card</a></div>

    <H>Details</H>
    <Facts rows={[
      ['Indent', ind ? <span key="i" style={{ cursor: 'pointer', color: 'var(--accent)', textDecoration: 'underline dotted' }} onClick={() => go('indent', ind.id)}>{ind.id}</span> : r.indent_id],
      ['Unit', r.unit], ['Party', r.party], ['Quality', r.quality], ['Shade / Pantone', r.shade_pantone], ['Yarn Design', r.yarn_design],
      ['Fastness', [r.fastness_type, r.fastness_remark].filter(Boolean).join(' · ')],
      ['Light Source', r.light_source === 'Other' ? (r.light_source_other || 'Other') : r.light_source],
      ['Given by', [ind?.request_given_by, ind?.branch].filter(Boolean).join(' · ')], ['Order Status', ind?.order_status],
      ['Other Remark', r.other_remark],
      ...(fd.lValue || fd.aValue || fd.bValue || fd.deValue ? [['L / A / B / ΔE', [fd.lValue, fd.aValue, fd.bValue, fd.deValue].map(v => v || '-').join(' / ')] as [string, any]] : []),
      ...(fd.remark ? [['Lab remark', fd.remark] as [string, any]] : []),
    ]} />
    {ind?.request_image && <a href={labImg(ind.request_image)} target="_blank" rel="noreferrer"><img src={labImg(ind.request_image)} alt="" style={{ marginTop: 8, maxWidth: 160, maxHeight: 120, borderRadius: 6, border: '1px solid var(--border-light)' }} /></a>}

    <H>Timeline</H>
    <div style={{ borderLeft: '2px solid var(--border-light)', marginLeft: 6, paddingLeft: 14 }}>
      {steps.map((s, i) => {
        const done = !!s.at
        const atMs = typeof s.at === 'string' ? new Date(s.at).getTime() : NaN
        const p = s.planned ? s.planned.getTime() : null
        const late = p === null ? null : done ? (isNaN(atMs) ? null : atMs - p) : now - p
        return <div key={i} style={{ position: 'relative', marginBottom: 10 }}>
          <span style={{ position: 'absolute', left: -21, top: 2, width: 12, height: 12, borderRadius: 6, background: done ? '#16A34A' : i === firstOpen ? '#F59E0B' : 'var(--border-medium, #D1D5DB)', border: '2px solid var(--bg-primary)' }} />
          <div style={{ fontSize: 12, fontWeight: 700, color: done ? 'var(--text-primary)' : 'var(--text-tertiary)' }}>{s.label}</div>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            {done ? [typeof s.at === 'string' ? fmt(s.at) : 'done', s.by && `by ${s.by}`].filter(Boolean).join(' · ') : 'not yet'}
            {p !== null && <> · planned {fmt(s.planned)}{late !== null && <b style={{ color: late > 0 ? '#B91C1C' : '#15803D' }}> · {late > 0 ? `${span(late)} late` : done ? 'on time' : `${span(-late)} left`}</b>}</>}
          </div>
          {s.note && <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{s.note}</div>}
        </div>
      })}
    </div>

    {(d.original || (d.rechecks || []).length > 0 || fd.redevelopRequestId) && <>
      <H>Rechecks</H>
      <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {d.original && <div>Recheck of <RequestLinkIn id={d.original.id} go={go} /> ({fmt(d.original.created_at)})</div>}
        {(d.rechecks || []).map((k: any) => <div key={k.id}>→ <RequestLinkIn id={k.id} go={go} /> made {fmt(k.created_at)}{k.fms_data?.labDecision ? ` · ${k.fms_data.labDecision}` : ''}</div>)}
        {fd.redevelopRequestId && !(d.rechecks || []).some((k: any) => k.id === fd.redevelopRequestId) && <div>→ redevelop: <RequestLinkIn id={fd.redevelopRequestId} go={go} /></div>}
      </div>
    </>}

    <H>Issues ({(d.issues || []).length})</H>
    {(d.issues || []).length === 0 ? <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>No issues.</div> :
      (d.issues || []).map((i: any) => <div key={i.id} style={{ border: '1px solid var(--border-light)', borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
          <b>{i.id}</b>
          <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 7px', borderRadius: 10, background: i.solved ? '#D1FAE5' : i.status === 'replied' ? '#FEF3C7' : '#FEE2E2', color: i.solved ? '#065F46' : i.status === 'replied' ? '#92400E' : '#991B1B' }}>
            {i.solved ? 'Solved' : i.status === 'replied' ? 'Replied' : 'Open'}</span>
          <span style={{ marginLeft: 'auto', fontSize: 10, color: 'var(--text-tertiary)' }}>{fmt(i.created_at)}{i.raised_by ? ` · ${i.raised_by}` : ''}</span>
        </div>
        <div style={{ fontSize: 12, margin: '4px 0' }}>{i.description}</div>
        {(i.messages || []).map((m: any) => <div key={m.id} style={{ fontSize: 11, background: m.author_kind === 'lab' ? '#EFF6FF' : '#F0FDF4', borderRadius: 6, padding: '4px 8px', marginTop: 4 }}>
          <b>{m.author}</b> <span style={{ color: 'var(--text-tertiary)' }}>{m.author_kind === 'lab' ? 'Lab' : m.author_kind === 'unit' ? 'Unit' : 'Branch'} · {fmt(m.created_at)}</span>
          {m.body && <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>}
          {(m.images || []).length > 0 && <div style={{ display: 'flex', gap: 4, marginTop: 3 }}>{m.images.map((p: string) => <a key={p} href={labImg(p)} target="_blank" rel="noreferrer"><img src={labImg(p)} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 4 }} /></a>)}</div>}
        </div>)}
        {i.solved && <div style={{ fontSize: 10, color: '#065F46', marginTop: 4 }}>✓ Solved{i.solved_by ? ` by ${i.solved_by}` : ''}{i.solved_at ? ` · ${fmt(i.solved_at)}` : ''}</div>}
      </div>)}

    {(d.history || []).length > 0 && <>
      <H>History ({d.history.length})</H>
      <div style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {d.history.map((h: any, i: number) => <div key={i} style={{ borderBottom: '1px solid var(--border-light)', paddingBottom: 3 }}>
          <span style={{ color: 'var(--text-tertiary)' }}>{fmt(h.created_at)} · {h.username || '-'}</span> · <b>{h.action}</b>{h.field ? ` (${h.field})` : ''}
          {h.old_value && <div style={{ color: 'var(--text-tertiary)', wordBreak: 'break-word' }}>was: {String(h.old_value).slice(0, 200)}</div>}
          {h.new_value && <div style={{ wordBreak: 'break-word' }}>{String(h.new_value).slice(0, 300)}</div>}
          {h.note && <div style={{ color: 'var(--text-secondary)' }}>{h.note}</div>}
        </div>)}
      </div>
    </>}
    {r.pc_remark && <><H>PC remark</H><div style={{ fontSize: 12 }}>{r.pc_remark}<div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>{[r.pc_remark_by, fmt(r.pc_remark_at)].filter(Boolean).join(' · ')}</div></div></>}
  </>
}
function RequestLinkIn({ id, go }: { id: string; go: (k: 'request' | 'indent', id: string) => void }) {
  return <span style={{ cursor: 'pointer', color: 'var(--accent)', fontWeight: 700, textDecoration: 'underline dotted' }} onClick={() => go('request', id)}>{id}</span>
}

function IndentBody({ d, go }: { d: any; go: (k: 'request' | 'indent', id: string) => void }) {
  const i = d.indent, rq: any[] = d.requests || []
  const stage = (r: any) => { const fd = r.fms_data || {}
    if (r.cancelled) return ['Cancelled', '#991B1B']
    if (fd.labDecision === 'approved') return [`Approved ${fd.approvedLabNumber || ''}`, '#15803D']
    if (fd.labDecision === 'rejected') return ['Rejected', '#B91C1C']
    if (fd.firstSubmissionAt) return ['Submitted', '#7C3AED']
    if (r.confirmed) return ['In Lab FMS', '#2563EB']
    return ['Lab Requested', '#B45309'] }
  const left = Math.max(0, (parseInt(i.num_lab_dip) || 0) - rq.length)
  return <>
    <Facts rows={[['Unit', i.unit], ['Party', i.party_name], ['Quality', i.quality], ['LabDIP', `${i.num_lab_dip} · ${rq.length} requested · ${i.closed ? 'closed' : `${left} left`}`],
      ['Order Status', i.order_status], ['Given by', [i.request_given_by, i.branch].filter(Boolean).join(' · ')], ['Made', [fmt(i.created_at), i.created_by].filter(Boolean).join(' · ')], ['Remarks', i.remarks]]} />
    {i.request_image && <a href={labImg(i.request_image)} target="_blank" rel="noreferrer"><img src={labImg(i.request_image)} alt="" style={{ marginTop: 8, maxWidth: 160, maxHeight: 120, borderRadius: 6 }} /></a>}
    <H>Requests ({rq.length})</H>
    {rq.length === 0 ? <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>No requests yet.</div> :
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}><tbody>
        {rq.map(r => { const [t, c] = stage(r); return <tr key={r.id} style={{ borderBottom: '1px solid var(--border-light)' }}>
          <td style={{ padding: '5px 4px' }}><RequestLinkIn id={r.id} go={go} /></td>
          <td style={{ padding: '5px 4px' }}>{r.shade_pantone || '-'}</td>
          <td style={{ padding: '5px 4px', fontWeight: 700, color: c }}>{t}</td>
        </tr> })}
      </tbody></table>}
  </>
}
