'use client'
// Leave Requests — a user asks for leave; an approver approves it with a COVER
// user and the pages that pass to the cover for those days (lib/leaveCover.ts).
// The cover gets those pages on top of their own only while the leave runs.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchPageList, type PageDef } from '@/lib/permissions'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import RecordGrid, { RGCol, rgBtn } from '@/components/RecordGrid'

const NEVER = ['/setup', '/leave/approve']
const transferable = (p: string) => !NEVER.some(n => p === n || p.startsWith(n + '/'))
const dmy = (ymd?: string | null) => (ymd ? ymd.slice(0, 10).split('-').reverse().join('/') : '—')
const dt = (iso?: string | null) => {
  if (!iso) return ''
  const d = new Date(iso); if (isNaN(d.getTime())) return ''
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const days = (a: string, b: string) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000) + 1
const rights = (p: any) => [p?.view || p?.edit || p?.delete ? 'View' : '', p?.edit ? 'Edit' : '', p?.delete ? 'Delete' : ''].filter(Boolean).join(' + ')
const plusDays = (ymd: string, n: number) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10) + n)).toISOString().slice(0, 10)

// [label, chip class]
const STATUS: Record<string, [string, string]> = {
  pending: ['Pending', 'wait'], approved: ['Approved', 'ok'], rejected: ['Rejected', 'bad'], cancelled: ['Cancelled', 'grey'],
}

export default function LeavePage() {
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('mine')
  const [pageDefs, setPageDefs] = useState<PageDef[]>([])
  const [reqOpen, setReqOpen] = useState(false)
  const [review, setReview] = useState<any>(null)
  const [showPages, setShowPages] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 4000) }

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/leave', { cache: 'no-store' }).then(x => x.json())
      if (!r.ok) { setError(r.error || 'Could not load'); return }
      setError(''); setData(r)
    } catch { setError('Network error') }
  }, [])
  useEffect(() => { load(); fetchPageList().then(setPageDefs).catch(() => {}) }, [load])
  useAutoRefresh(load)
  useEffect(() => { if (data?.me?.isApprover && data.queue?.length && tab === 'mine' && !data.mine?.length) setTab('approve') }, [data]) // eslint-disable-line

  const labelOf = useMemo(() => {
    const m = new Map(pageDefs.map(p => [p.path, `${p.group} · ${p.label}`]))
    return (path: string) => m.get(path) || path
  }, [pageDefs])

  const post = async (body: any, okMsg?: string) => {
    setBusy(true)
    try {
      const r = await fetch('/api/leave', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!r.ok) { alert(r.error || 'Failed'); if (r.stale) load(); return false }
      if (okMsg) say(okMsg)
      await load()
      return true
    } finally { setBusy(false) }
  }

  // one list: an approver sees everyone's (latest 300) + their own; anyone else only their own
  const rows: any[] = useMemo(() => {
    if (!data) return []
    const seen = new Set<string>(); const out: any[] = []
    for (const l of [...(data.queue || []), ...(data.all || []), ...(data.mine || [])]) if (!seen.has(l.id)) { seen.add(l.id); out.push(l) }
    return out.sort((a, b) => String(b.from_date).localeCompare(String(a.from_date)))
  }, [data])

  if (error && !data) return <div className="content"><div className="card" style={{ padding: 24, color: '#991B1B' }}>⚠ {error}</div></div>
  if (!data) return <div className="content" style={{ textAlign: 'center', padding: 60, color: 'var(--text-tertiary)' }}>Loading…</div>
  const me = data.me; const today: string = data.today
  const userName = (id: string) => data.users.find((u: any) => u.id === id)?.username || '—'
  const isNow = (l: any) => l.status === 'approved' && l.from_date <= today && l.to_date >= today
  const isUpcoming = (l: any) => l.status === 'approved' && l.from_date > today
  const isHistory = (l: any) => (l.status === 'approved' && l.to_date < today) || l.status === 'rejected' || l.status === 'cancelled'
  const mineRow = (l: any) => l.user_id === me.id
  const nil = <span className="ord-nil">—</span>

  const actionsFor = (l: any) => {
    const out: React.ReactElement[] = []
    const own = mineRow(l)
    const inQueue = (data.queue || []).find((x: any) => x.id === l.id)   // the queue row carries the requester's pages
    if (l.status === 'pending' && inQueue && me.isApprover && (!own || me.isAdmin))
      out.push(<button key="r" style={rgBtn('green')} disabled={busy} onClick={() => setReview(inQueue)}>Review</button>)
    if (l.status === 'pending' && (own || me.isApprover))
      out.push(<button key="c" style={rgBtn('red')} disabled={busy} onClick={() => confirm(`Cancel leave ${dmy(l.from_date)} – ${dmy(l.to_date)} for ${l.username}?`) && post({ action: 'cancel', id: l.id }, `Leave of ${l.username} cancelled`)}>Cancel</button>)
    if (isUpcoming(l) && me.isApprover)
      out.push(<button key="c2" style={rgBtn('red')} disabled={busy} onClick={() => confirm(`Cancel the approved leave of ${l.username} (${dmy(l.from_date)} – ${dmy(l.to_date)})? The cover will not start.`) && post({ action: 'cancel', id: l.id }, `Leave of ${l.username} cancelled`)}>Cancel leave</button>)
    if (isNow(l) && me.isApprover)
      out.push(<button key="e" style={rgBtn('red')} disabled={busy} onClick={() => confirm(`${l.username} is back today? The cover by ${l.cover_username} ends today.`) && post({ action: 'end_today', id: l.id }, `${l.username} is back — the cover ends today`)}>End today</button>)
    return out
  }

  const cols: RGCol[] = [
    { key: 'username', label: 'Employee', width: 130, pin: true, sort: l => l.username || '', text: l => l.username || '',
      render: l => <div><b>{l.username}</b>{l.requested_by && l.requested_by !== l.username && <div className="ord-tiny">asked by {l.requested_by}</div>}</div> },
    { key: 'from', label: 'From', width: 96, sort: l => l.from_date, text: l => dmy(l.from_date), render: l => dmy(l.from_date) },
    { key: 'to', label: 'To', width: 96, sort: l => l.to_date, text: l => dmy(l.to_date), render: l => dmy(l.to_date) },
    { key: 'days', label: 'Days', width: 60, num: true, sort: l => days(l.from_date, l.to_date), text: l => String(days(l.from_date, l.to_date)), render: l => days(l.from_date, l.to_date) },
    { key: 'reason', label: 'Reason', width: 240, text: l => l.reason || '', render: l => l.reason || nil },
    { key: 'cover', label: 'Cover', width: 150, sort: l => l.cover_username || '', text: l => l.cover_username || (l.suggested_cover_id ? userName(l.suggested_cover_id) : ''),
      render: l => l.cover_username ? <b>{l.cover_username}</b> : l.status === 'pending' && l.suggested_cover_id ? <span className="ord-tiny">suggested: {userName(l.suggested_cover_id)}</span> : nil },
    { key: 'pages', label: 'Pages to cover', width: 116, num: true, noFilter: true, sort: l => Object.keys(l.pages || {}).length,
      render: l => { const n = Object.keys(l.pages || {}).length
        return n ? <a style={{ color: 'var(--accent)', fontWeight: 600, cursor: 'pointer' }} title="See the pages" onClick={() => setShowPages(l)}>{n} page{n === 1 ? '' : 's'}</a> : nil } },
    { key: 'status', label: 'Status', width: 150, sort: l => l.status, text: l => (STATUS[l.status]?.[0] || l.status) + (isNow(l) ? ' on leave now' : ''),
      render: l => <div><span className={'spl-stg ' + (STATUS[l.status]?.[1] || 'grey')}>{STATUS[l.status]?.[0] || l.status}</span>
        {isNow(l) && <div className="ord-tiny" style={{ color: '#047857', fontWeight: 700 }}>on leave now</div>}
        {isUpcoming(l) && <div className="ord-tiny">starts in {days(today, l.from_date) - 1} day{days(today, l.from_date) - 1 === 1 ? '' : 's'}</div>}</div> },
    { key: 'decided', label: 'Decided', width: 220, text: l => [l.decided_by, l.cancelled_by, l.decision_note].filter(Boolean).join(' '),
      render: l => !(l.decided_by || l.cancelled_by) ? nil : <div style={{ whiteSpace: 'normal' }}>
        {l.decided_by ? <>{l.decided_by} · {dt(l.decided_at)}</> : null}
        {l.cancelled_by && <div className={l.decided_by ? 'ord-tiny' : undefined}>cancelled by {l.cancelled_by} · {dt(l.cancelled_at)}</div>}
        {l.decision_note && <div className="ord-tiny">“{l.decision_note}”</div>}</div> },
    { key: 'asked', label: 'Asked on', width: 130, hidden: true, sort: l => l.created_at, text: l => dt(l.created_at), render: l => dt(l.created_at) || nil },
    { key: 'act', label: 'Actions', width: 190, noFilter: true, render: l => <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{actionsFor(l)}</span> },
  ]

  const q = (data.queue || []).length
  const tabs = [
    { key: 'mine', label: 'My requests', match: mineRow },
    ...(me.isApprover ? [
      { key: 'approve', label: 'To approve', match: (l: any) => l.status === 'pending', dot: q > 0 },
      { key: 'now', label: 'On leave now', match: isNow },
      { key: 'upcoming', label: 'Upcoming', match: isUpcoming },
      { key: 'history', label: 'History', match: isHistory },
      { key: 'all', label: 'All', match: () => true },
    ] : []),
  ]
  const cur = tabs.find(t => t.key === tab) || tabs[0]
  const soon = rows.filter(l => isUpcoming(l) && l.from_date <= plusDays(today, 7)).length
  const myPending = rows.filter(l => mineRow(l) && l.status === 'pending').length
  const myNext = rows.filter(l => mineRow(l) && isUpcoming(l)).map(l => l.from_date).sort()[0]

  const exportExcel = async (list: any[]) => {
    const XLSX = await import('xlsx')
    const ws = XLSX.utils.json_to_sheet(list.map(l => ({ Employee: l.username, 'Asked by': l.requested_by || '', From: dmy(l.from_date), To: dmy(l.to_date), Days: days(l.from_date, l.to_date),
      Reason: l.reason || '', Cover: l.cover_username || '', Pages: Object.keys(l.pages || {}).length, Status: STATUS[l.status]?.[0] || l.status,
      'Decided by': l.decided_by || '', 'Decided on': dt(l.decided_at), Note: l.decision_note || '', 'Cancelled by': l.cancelled_by || '', 'Cancelled on': dt(l.cancelled_at), 'Asked on': dt(l.created_at) })))
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Leave'); XLSX.writeFile(wb, 'leave-requests.xlsx')
  }

  // the pages of one leave, by group
  const pageGroups = (l: any) => { const g = new Map<string, { label: string; perm: any }[]>()
    for (const [path, perm] of Object.entries(l.pages || {})) { const [grp, ...rest] = labelOf(path).split(' · '); const name = rest.join(' · ') || grp
      const k = rest.length ? grp : 'Other'; g.set(k, [...(g.get(k) || []), { label: name, perm }]) }
    return [...g.entries()] }

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      {/* today */}
      {(data.coveringToday?.length > 0 || data.onLeaveToday?.length > 0) && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          {data.coveringToday.map((c: any) => (
            <div key={c.leave_id} style={{ flex: '1 1 320px', background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 10, padding: '10px 14px', fontSize: 13 }}>
              <div style={{ fontWeight: 700, color: '#1D4ED8' }}>You are covering {c.username} until {dmy(c.to_date)}</div>
              <div style={{ fontSize: 12, color: '#1E3A8A', marginTop: 4 }}>Added to your menu for these days: {c.pages.map(labelOf).join(' · ') || '—'}</div>
            </div>
          ))}
          {data.onLeaveToday?.length > 0 && (
            <div style={{ flex: '1 1 320px', background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '10px 14px', fontSize: 13 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>On leave today</div>
              {data.onLeaveToday.map((l: any) => (
                <div key={l.id} style={{ fontSize: 12 }}><strong>{l.username}</strong> till {dmy(l.to_date)} · covered by <strong>{l.cover_username || '—'}</strong></div>
              ))}
            </div>
          )}
        </div>
      )}
      <RecordGrid code="LV" color="#0369A1" title="Leave Requests"
        subtitle="Ask for leave · an approver picks the cover and the pages that pass to the cover for those days"
        kpis={me.isApprover
          ? [{ label: 'To approve', value: q, color: q ? '#B45309' : undefined }, { label: 'On leave today', value: (data.onLeaveToday || []).length },
             { label: 'Starting in 7 days', value: soon }, { label: 'My pending', value: myPending, color: myPending ? '#B45309' : undefined }]
          : [{ label: 'My pending', value: myPending, color: myPending ? '#B45309' : undefined }, { label: 'My next leave', value: myNext ? dmy(myNext) : '—' },
             { label: 'On leave today', value: (data.onLeaveToday || []).length }]}
        tabs={tabs} defaultTab="mine" tab={tab} onTab={setTab}
        rows={rows} columns={cols} idOf={l => l.id} prefPage="leave-requests" noun="request"
        pickers={me.isApprover ? [{ key: 'emp', label: 'Employee', of: (l: any) => l.username }, { key: 'cover', label: 'Cover', of: (l: any) => l.cover_username }] : undefined}
        barExtra={me.isApprover ? <button className="ord-btn" onClick={() => exportExcel(rows.filter(cur.match))}>⬇ Excel</button> : undefined}
        headerRight={<button style={{ ...rgBtn('green'), padding: '7px 14px', fontSize: 13 }} onClick={() => setReqOpen(true)}>+ Request Leave</button>}
        searchPlaceholder="Search employee, reason, cover, note…"
        searchFields={l => [l.username, l.reason, l.cover_username, l.requested_by, l.decided_by, l.decision_note, dmy(l.from_date), dmy(l.to_date)]}
        onRefresh={load} toast={toast}
        legend={<>On the leave days the cover gets the ticked pages in the menu on top of their own, and loses them when the leave ends · Setup pages never pass to a cover · History = leaves that are over, rejected or cancelled</>}
        emptyText={tab === 'mine' ? 'No leave requests yet — use “+ Request Leave”.' : tab === 'approve' ? 'Nothing waiting for approval.' : 'No leave requests here.'} />

      {showPages && (
        <div className="modal-overlay" onClick={() => setShowPages(null)}>
          <div className="modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><span className="modal-title">Pages to cover — {showPages.username}</span><button className="small" onClick={() => setShowPages(null)}>✕</button></div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
              {dmy(showPages.from_date)} – {dmy(showPages.to_date)} · cover: <b>{showPages.cover_username || '—'}</b> · {Object.keys(showPages.pages || {}).length} pages
            </div>
            <div style={{ maxHeight: 380, overflowY: 'auto', border: '1px solid var(--border-light)', borderRadius: 8, padding: '6px 10px' }}>
              {pageGroups(showPages).map(([grp, list]) => (
                <div key={grp} style={{ marginBottom: 8 }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '6px 0 2px' }}>{grp} · {list.length}</div>
                  {list.map((p, i) => <div key={i} style={{ display: 'flex', fontSize: 12, padding: '2px 0' }}><span style={{ flex: 1 }}>{p.label}</span><span style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>{rights(p.perm)}</span></div>)}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}><button onClick={() => setShowPages(null)}>Close</button></div>
          </div>
        </div>
      )}
      {reqOpen && <RequestModal data={data} busy={busy} onClose={() => setReqOpen(false)}
        onSave={async b => { if (await post({ action: 'request', ...b }, 'Leave requested — waiting for approval')) setReqOpen(false) }} />}
      {review && <ReviewModal leave={review} data={data} pageDefs={pageDefs} labelOf={labelOf} busy={busy} onClose={() => setReview(null)}
        onApprove={async b => { if (await post({ action: 'approve', id: review.id, ...b }, `Approved — ${review.username}'s pages go to the cover for ${dmy(review.from_date)} – ${dmy(review.to_date)}`)) setReview(null) }}
        onReject={async note => { if (await post({ action: 'reject', id: review.id, note }, `Leave of ${review.username} rejected`)) setReview(null) }} />}
    </div>
  )
}

function RequestModal({ data, busy, onClose, onSave }: { data: any; busy: boolean; onClose: () => void; onSave: (b: any) => void }) {
  const [userId, setUserId] = useState(data.me.id)
  const [from, setFrom] = useState(data.today)
  const [to, setTo] = useState(data.today)
  const [reason, setReason] = useState('')
  const [cover, setCover] = useState('')
  const others = data.users.filter((u: any) => u.id !== userId)
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">🏖 Request Leave</span><button className="small" onClick={onClose}>✕</button></div>
        {data.me.isApprover && (
          <div className="form-group"><label>For</label>
            <select value={userId} onChange={e => { setUserId(e.target.value); if (cover === e.target.value) setCover('') }}>
              {data.users.map((u: any) => <option key={u.id} value={u.id}>{u.username}{u.id === data.me.id ? ' (me)' : ''}</option>)}
            </select>
          </div>
        )}
        <div style={{ display: 'flex', gap: 10 }}>
          <div className="form-group" style={{ flex: 1 }}><label>From</label>
            <input type="date" value={from} min={data.me.isAdmin ? undefined : data.today} onChange={e => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value) }} /></div>
          <div className="form-group" style={{ flex: 1 }}><label>To</label>
            <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></div>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', margin: '-4px 0 10px' }}>{from && to && to >= from ? `${days(from, to)} day${days(from, to) === 1 ? '' : 's'} (full days)` : ''}</div>
        <div className="form-group"><label>Reason</label>
          <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Family function" /></div>
        <div className="form-group"><label>Suggested cover <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>(optional — the approver decides)</span></label>
          <select value={cover} onChange={e => setCover(e.target.value)}>
            <option value="">— None —</option>
            {others.map((u: any) => <option key={u.id} value={u.id}>{u.username}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !from || !to || to < from || !reason.trim()}
            onClick={() => onSave({ user_id: userId, from_date: from, to_date: to, reason, suggested_cover_id: cover || null })}>{busy ? 'Saving…' : 'Send request'}</button>
        </div>
      </div>
    </div>
  )
}

function ReviewModal({ leave, data, pageDefs, labelOf, busy, onClose, onApprove, onReject }: {
  leave: any; data: any; pageDefs: PageDef[]; labelOf: (p: string) => string; busy: boolean
  onClose: () => void; onApprove: (b: any) => void; onReject: (note: string) => void
}) {
  // the requester's pages (an admin requester: any page except Setup)
  const offered: { path: string; perm: any }[] = useMemo(() => {
    if (leave.requester_pages) return Object.entries(leave.requester_pages).map(([path, perm]) => ({ path, perm }))
    return pageDefs.filter(p => transferable(p.path)).map(p => ({ path: p.path, perm: { view: true, edit: true, delete: true } }))
  }, [leave, pageDefs])
  const [cover, setCover] = useState(leave.suggested_cover_id || '')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  useEffect(() => { setPicked(new Set(offered.map(o => o.path))) }, [offered])
  const [note, setNote] = useState('')
  const others = data.users.filter((u: any) => u.id !== leave.user_id)
  const toggle = (p: string) => setPicked(prev => { const n = new Set(prev); n.has(p) ? n.delete(p) : n.add(p); return n })
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 620 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">Review leave — {leave.username}</span><button className="small" onClick={onClose}>✕</button></div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>
          <strong>{dmy(leave.from_date)} – {dmy(leave.to_date)}</strong> · {days(leave.from_date, leave.to_date)} day(s)
          <div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>“{leave.reason}”</div>
        </div>
        <div className="form-group"><label>Cover person</label>
          <select value={cover} onChange={e => setCover(e.target.value)}>
            <option value="">— Pick who does the work —</option>
            {others.map((u: any) => <option key={u.id} value={u.id}>{u.username}{u.id === leave.suggested_cover_id ? ' (suggested)' : ''}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
          <label style={{ fontWeight: 700, fontSize: 12 }}>Pages that go to the cover for these days</label>
          <span style={{ flex: 1 }} />
          <button className="xs" onClick={() => setPicked(new Set(offered.map(o => o.path)))}>All</button>
          <button className="xs" onClick={() => setPicked(new Set())}>None</button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 6 }}>
          {leave.requester_is_admin ? `${leave.username} is an admin — tick only the pages the cover really needs.` : `${leave.username}'s own rights on each page.`} Setup pages never pass to a cover.
        </div>
        <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--border-light)', borderRadius: 8, padding: 6, marginBottom: 12 }}>
          {offered.length === 0 && <div style={{ padding: 10, color: 'var(--text-tertiary)' }}>{leave.username} has no pages that can pass to a cover.</div>}
          {offered.map(o => (
            <label key={o.path} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 6px', fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={picked.has(o.path)} onChange={() => toggle(o.path)} style={{ width: 'auto', margin: 0 }} />
              <span style={{ flex: 1 }}>{labelOf(o.path)}</span>
              <span style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>{rights(o.perm)}</span>
            </label>
          ))}
        </div>
        <div className="form-group"><label>Note <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>(optional)</span></label>
          <input value={note} onChange={e => setNote(e.target.value)} /></div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button onClick={onClose}>Close</button>
          <button disabled={busy} style={{ color: '#991B1B', borderColor: '#FCA5A5' }}
            onClick={() => confirm(`Reject ${leave.username}'s leave?`) && onReject(note)}>✕ Reject</button>
          <button className="primary" disabled={busy || !cover || picked.size === 0}
            onClick={() => onApprove({ cover_user_id: cover, pages: [...picked], note })}>{busy ? 'Saving…' : `✓ Approve · ${picked.size} page${picked.size === 1 ? '' : 's'} to cover`}</button>
        </div>
      </div>
    </div>
  )
}
