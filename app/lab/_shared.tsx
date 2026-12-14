'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { scopeOf, scopeLabel } from '@/lib/scope'
import { usePageEdit } from '@/components/PageGuard'
import { usePermission } from '@/lib/permissions'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'

// ── Options ───────────────────────────────────────────────────────────────────
export const LAB_UNIT_OPTIONS    = ['UDHNA','CKU','EMB','EYEHOOK','WWF','VAU','Others (external)']
export const LAB_ORDER_STATUS    = ['Order in System','Order Pending','Self Development','Self Approval']
export const LAB_LIGHT_SOURCE    = ['D-65','TL-84','CWF','Other']
export const LAB_BRANCHES        = ['Delhi','Mumbai','Ludhiana','Ulhasnagar','Bangalore','Tirupur','Udhna','KDC','Kolkatta','EMB','Ahmedabad','Sadar Bazar','Tirupur Showroom','Other']
export const LAB_FASTNESS_TYPES  = ['Normal','High']

// ── API helpers ───────────────────────────────────────────────────────────────
export async function labApi(params?: Record<string, string>) {
  const qs = params ? '?' + new URLSearchParams(params).toString() : ''
  const res = await fetch(`/api/lab${qs}`, { cache: 'no-store' })
  return res.json()
}

export async function labPost(body: Record<string, any>) {
  const res = await fetch('/api/lab', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return res.json()
}

/** the signed-in user's Data access (null = Full access) — for the tag and to hide Lab-only buttons */
export function useMyScope() {
  const [sc, setSc] = useState<ReturnType<typeof scopeOf>>(null)
  useEffect(() => {
    const read = () => { try { setSc(scopeOf(JSON.parse(localStorage.getItem('dyeflow_session') || 'null'))) } catch {} }
    read(); window.addEventListener('storage', read)
    return () => window.removeEventListener('storage', read)
  }, [])
  return sc
}
export function ScopeTag() {
  const sc = useMyScope()
  if (!sc) return null
  return <div style={{ display: 'inline-block', fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 12, marginBottom: 10,
    background: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE' }}>Showing only: {scopeLabel(sc)}</div>
}

/** Lab pages: reload by themselves (Factory Settings → Auto refresh), never while a popup is open,
 *  someone is typing, or a save is still running. Shows "Updated 12 s ago". */
export function LabRefresh({ load, enabled = true }: { load: () => unknown; enabled?: boolean }) {
  useAutoRefresh(() => load(), { enabled })
  return <div style={{ textAlign: 'right', margin: '-6px 0 4px' }}><RefreshStamp /></div>
}

// ── Compact Stat Card ─────────────────────────────────────────────────────────
export function StatCard({ label, value, color = '#137E43', badge, borderColor }: {
  label: string; value: number | string; color?: string; badge?: string; borderColor?: string
}) {
  return (
    <div style={{ background: 'var(--bg-primary)', borderRadius: 10, padding: '14px 16px',
      border: `1px solid ${borderColor || 'var(--border-light)'}`,
      flex: '1 1 140px', minWidth: 140 }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)',
        textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, color, lineHeight: 1 }}>{value}</div>
      {badge && <div style={{ fontSize: 10, color: 'var(--text-tertiary)', marginTop: 4 }}>{badge}</div>}
    </div>
  )
}

// ── ID generators ─────────────────────────────────────────────────────────────
export function genIndentId(indents: any[]) {
  if (!indents.length) return 'LAB-IND-001'
  const nums = indents.map(x => parseInt(x.id?.replace(/\D/g,'') || '0')).filter(Boolean)
  return 'LAB-IND-' + String(Math.max(0,...nums) + 1).padStart(3, '0')
}

export function genRequestId(requests: any[]) {
  if (!requests.length) return 'LR-0001'
  const nums = requests.map(x => parseInt(x.id?.replace(/\D/g,'') || '0')).filter(Boolean)
  return 'LR-' + String(Math.max(0,...nums) + 1).padStart(4, '0')
}

export function genIssueId(issues: any[]) {
  if (!issues.length) return 'ISSUE-0001'
  const nums = issues.map(x => parseInt(x.id?.replace(/\D/g,'') || '0')).filter(Boolean)
  return 'ISSUE-' + String(Math.max(0,...nums) + 1).padStart(4, '0')
}

// ── Format ────────────────────────────────────────────────────────────────────
export function fmtDateTime(d: any) {
  if (!d) return '-'
  try { return new Date(d).toLocaleString('en-GB') } catch { return String(d) }
}

export function fmtDate(d: any) {
  if (!d) return '-'
  try { return new Date(d).toLocaleDateString('en-GB') } catch { return String(d) }
}

// ── Issue badge ───────────────────────────────────────────────────────────────
export function IssueBadge({ count }: { count: number }) {
  return (
    <span style={{ padding: '3px 9px', borderRadius: 4, fontSize: 11, fontWeight: 600,
      background: count > 0 ? 'var(--warning-light)' : 'var(--success-light)',
      color: count > 0 ? 'var(--warning)' : 'var(--success)' }}>
      {count > 0 ? `${count} Open` : 'No Issues'}
    </span>
  )
}

// ── Issues modal: every issue of a request with its reply thread ─────────────
// Lab raises an issue → the unit replies (ERP login here, or the branch person
// through the WhatsApp reply link) → Lab marks it Solved. Status:
// 🔴 Open (waiting for unit) · 🟡 Replied (waiting for Lab) · ✓ Solved.
// Only Lab (an admin, or a login without a Unit) can mark Solved.
const ISSUE_STATUS: Record<string, { bg: string; fg: string; label: string }> = {
  open:    { bg: '#FEE2E2', fg: '#991B1B', label: '🔴 Open — waiting for unit' },
  replied: { bg: '#FEF3C7', fg: '#92400E', label: '🟡 Replied — waiting for Lab' },
  solved:  { bg: '#D1FAE5', fg: '#065F46', label: '✓ Solved' },
}
const labImg = (p: string) => `/api/lab/image?path=${encodeURIComponent(p)}`

export function IssuesModal({ requestId, onClose, onToggle, onAdd }: {
  requestId: string
  onClose: () => void
  allIssues?: any[]
  onToggle: (id: string) => unknown
  onAdd: (desc: string, priority: string) => unknown
}) {
  const [thread, setThread] = useState<{ issues: any[]; person: any } | null>(null)
  const [error, setError] = useState('')
  const [desc, setDesc] = useState('')
  const [priority, setPriority] = useState('Medium')
  const [busy, setBusy] = useState('')
  const [drafts, setDrafts] = useState<Record<string, { text: string; photos: string[] }>>({})
  const [links, setLinks] = useState<Record<string, { url: string; msg: string; wa: string }>>({})
  const fileFor = useRef<string>('')
  const fileRef = useRef<HTMLInputElement>(null)
  // View-only on this page → nothing can be written (no reply, no new issue).
  // With Edit: Lab (no Data-access restriction) raises / solves / sends WhatsApp; unit staff only reply.
  const { canEdit } = usePageEdit()
  const myScope = useMyScope()
  const isLab = { current: canEdit && !myScope }
  // Replying is about the issue, not the page it was opened from: Edit on this page OR
  // Edit on Lab With Issue (a unit login often has only View on Lab Requested).
  const issuesPerm = usePermission('/lab/with-issue')
  const canReply = canEdit || issuesPerm.canEdit || issuesPerm.isAdmin

  const load = useCallback(async () => {
    const r = await fetch(`/api/lab?type=issue_thread&request_id=${encodeURIComponent(requestId)}`, { cache: 'no-store' }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!r.ok) { setError(r.error || 'Could not load'); return }
    setError(''); setThread({ issues: r.issues || [], person: r.person || null })
  }, [requestId])
  useEffect(() => { load() }, [load])

  const draft = (id: string) => drafts[id] || { text: '', photos: [] }
  const setDraft = (id: string, d: Partial<{ text: string; photos: string[] }>) => setDrafts(p => ({ ...p, [id]: { ...draft(id), ...d } }))

  const addPhoto = async (issueId: string, f: File) => {
    if (draft(issueId).photos.length >= 3) { alert('Up to 3 photos per reply.'); return }
    try {
      setBusy('Making the photo smaller…')
      const { compressImage } = await import('@/lib/imageCompress')
      const blob = await compressImage(f)
      setBusy('Uploading…')
      const fd = new FormData()
      fd.append('folder', 'issues')
      fd.append('file', blob, blob.type === 'image/webp' ? 'photo.webp' : blob.type === 'image/png' ? 'photo.png' : 'photo.jpg')
      const r = await fetch('/api/lab/image', { method: 'POST', body: fd }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!r.ok) { alert('Photo not added: ' + (r.error || '')); return }
      setDraft(issueId, { photos: [...draft(issueId).photos, r.path] })
    } catch (e: any) { alert(e?.message || 'Photo could not be read.') }
    finally { setBusy('') }
  }

  const sendReply = async (issueId: string) => {
    const d = draft(issueId)
    if (!d.text.trim() && !d.photos.length) return
    setBusy('Sending…')
    try {
      const r = await labPost({ action: 'post_message', issueId, body: d.text, images: d.photos })
      if (!r.ok) { alert('Not sent: ' + (r.error || '')); return }
      setDrafts(p => ({ ...p, [issueId]: { text: '', photos: [] } }))
      await load()
    } finally { setBusy('') }
  }

  const whatsapp = async (issue: any) => {
    setBusy('Making the reply link…')
    try {
      const r = await labPost({ action: 'reply_link', issueId: issue.id })
      if (!r.ok) { alert(r.error || 'Could not make the link'); return }
      const url = `${window.location.origin}/lab-reply/${r.token}`
      const rq = r.request || {}
      const msg = `Ginza Lab — issue on lab request ${rq.id || ''}\n${rq.party || ''}${rq.quality ? ' · ' + rq.quality : ''}${rq.shade_pantone ? '\n' + rq.shade_pantone : ''}\n\nIssue: ${issue.description}\n\nPlease reply here (photo can be added):\n${url}`
      let mobile = String(r.person?.mobile || '').replace(/\D/g, '')
      if (mobile.length === 10) mobile = '91' + mobile
      const wa = `https://wa.me/${mobile}?text=${encodeURIComponent(msg)}`
      setLinks(p => ({ ...p, [issue.id]: { url, msg, wa } }))
      window.open(wa, '_blank', 'noopener')
      await load()
    } finally { setBusy('') }
  }

  const issues = thread?.issues || []
  const fmtT = (iso: string) => fmtDateTime(iso)
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 640 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Issues for {requestId}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f && fileFor.current) addPhoto(fileFor.current, f) }} />
        {error && <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 6, padding: '8px 10px', fontSize: 12, marginBottom: 10 }}>⚠ {error}</div>}
        {!thread && !error && <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-tertiary)' }}>Loading…</div>}
        {thread && issues.length === 0 && (
          <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-tertiary)', fontSize: 13 }}>No issues yet for this request.</div>
        )}
        <div style={{ maxHeight: '55vh', overflowY: 'auto', marginBottom: 12 }}>
          {issues.map(issue => {
            const st = ISSUE_STATUS[issue.status] || (issue.solved ? ISSUE_STATUS.solved : ISSUE_STATUS.open)
            const d = draft(issue.id)
            const solved = issue.solved || issue.status === 'solved'
            return (
              <div key={issue.id} style={{ border: `1px solid ${solved ? 'var(--success)' : 'var(--border-light)'}`, borderRadius: 10, padding: '10px 12px', marginBottom: 10,
                background: solved ? 'var(--success-light)' : 'var(--bg-primary)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)' }}>{issue.id}</span>
                  <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4,
                    background: issue.priority === 'High' ? 'var(--danger-light)' : 'var(--warning-light)', color: issue.priority === 'High' ? 'var(--danger)' : 'var(--warning)' }}>{issue.priority}</span>
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 10, background: st.bg, color: st.fg }}>{st.label}</span>
                  <span style={{ flex: 1 }} />
                  {isLab.current && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                      <input type="checkbox" checked={!!issue.solved} style={{ width: 'auto', margin: 0, accentColor: 'var(--success)' }}
                        onChange={async () => { await onToggle(issue.id); await load() }} />
                      {solved ? 'Solved' : 'Mark Solved'}
                    </label>
                  )}
                </div>
                <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{issue.description}</div>
                <div style={{ fontSize: 10, color: 'var(--text-tertiary)', marginTop: 3 }}>
                  Raised {issue.raised_by ? `by ${issue.raised_by} · ` : ''}{fmtT(issue.created_at)}
                  {issue.solved_at && <span style={{ color: 'var(--success)', marginLeft: 8 }}>Solved{issue.solved_by ? ` by ${issue.solved_by}` : ''}: {fmtT(issue.solved_at)}</span>}
                </div>

                {/* thread */}
                {(issue.messages || []).length > 0 && (
                  <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {issue.messages.map((m: any) => {
                      const fromLab = m.author_kind === 'lab'
                      return (
                        <div key={m.id} style={{ alignSelf: fromLab ? 'flex-start' : 'flex-end', maxWidth: '85%', borderRadius: 10, padding: '6px 10px',
                          background: fromLab ? 'var(--bg-secondary)' : '#DCFCE7', border: '1px solid var(--border-light)' }}>
                          <div style={{ fontSize: 10, fontWeight: 700, color: fromLab ? 'var(--accent)' : '#166534' }}>
                            {m.author} · {m.author_kind === 'lab' ? 'Lab' : m.author_kind === 'unit' ? 'Unit' : 'Branch (WhatsApp link)'}
                          </div>
                          {m.body && <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{m.body}</div>}
                          {(m.images || []).length > 0 && (
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                              {m.images.map((p: string) => <a key={p} href={labImg(p)} target="_blank" rel="noreferrer"><img src={labImg(p)} alt="" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 6 }} /></a>)}
                            </div>
                          )}
                          <div style={{ fontSize: 9, color: 'var(--text-tertiary)', textAlign: 'right', marginTop: 2 }}>{fmtT(m.created_at)}</div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* reply */}
                {!solved && !canReply && (
                  <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-tertiary)' }}>View only — you can't reply here. Ask the admin for Edit on "Lab With Issue" (User Management).</div>
                )}
                {!solved && canReply && (
                  <div style={{ marginTop: 8 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                      <textarea rows={1} value={d.text} placeholder="Write a reply…" onChange={e => setDraft(issue.id, { text: e.target.value })}
                        onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendReply(issue.id) }}
                        style={{ flex: 1, fontSize: 13, padding: '6px 8px', border: '1px solid var(--border-medium)', borderRadius: 6, resize: 'vertical', minHeight: 34 }} />
                      <button className="small" title="Add a photo" disabled={!!busy || d.photos.length >= 3} onClick={() => { fileFor.current = issue.id; fileRef.current?.click() }}>📷</button>
                      <button className="small primary" disabled={!!busy || (!d.text.trim() && !d.photos.length)} onClick={() => sendReply(issue.id)}>Send</button>
                    </div>
                    {d.photos.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                        {d.photos.map(p => (
                          <span key={p} style={{ position: 'relative' }}>
                            <img src={labImg(p)} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6 }} />
                            <button className="xs" onClick={() => setDraft(issue.id, { photos: d.photos.filter(x => x !== p) })} style={{ position: 'absolute', top: -4, right: -4, padding: '0 4px' }}>✕</button>
                          </span>
                        ))}
                      </div>
                    )}
                    {isLab.current && (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
                        <button className="xs" disabled={!!busy} onClick={() => whatsapp(issue)}
                          title={thread?.person?.mobile ? `Opens WhatsApp to ${thread.person.name} (${thread.person.mobile})` : 'Opens WhatsApp — pick the contact there'}
                          style={{ background: '#25D366', color: '#fff', borderColor: '#25D366', fontWeight: 700 }}>
                          📲 Send on WhatsApp{thread?.person?.name ? ` to ${thread.person.name}` : ''}
                        </button>
                        {issue.has_link && !links[issue.id] && <span style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>link sent before (a new one replaces it)</span>}
                        {links[issue.id] && (
                          <button className="xs" onClick={() => { navigator.clipboard?.writeText(links[issue.id].msg).then(() => alert('Message with the reply link copied — paste it in email or chat.')) }}>📋 Copy message + link</button>
                        )}
                        {!thread?.person?.mobile && <span style={{ fontSize: 10, color: '#B45309' }}>No mobile in Branch Master for this person</span>}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {busy && <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 8 }}>{busy}</div>}
        {isLab.current && (
          <div style={{ borderTop: '1px solid var(--border-light)', paddingTop: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Raise New Issue</div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              {['Normal', 'Medium', 'High'].map(p => (
                <button key={p} onClick={() => setPriority(p)}
                  style={{ fontSize: 11, padding: '3px 10px', borderRadius: 4, cursor: 'pointer', border: 'none', fontWeight: priority === p ? 700 : 400,
                    background: priority === p ? 'var(--accent)' : 'var(--bg-secondary)', color: priority === p ? '#fff' : 'var(--text-secondary)' }}>{p}</button>
              ))}
            </div>
            <textarea value={desc} rows={2} onChange={e => setDesc(e.target.value)} placeholder="Describe the issue…"
              style={{ width: '100%', padding: '8px 10px', fontSize: 13, border: '1px solid var(--border-medium)', borderRadius: 6,
                background: 'var(--bg-primary)', color: 'var(--text-primary)', marginBottom: 8, resize: 'vertical', boxSizing: 'border-box' }} />
            <button className="primary" disabled={!desc.trim() || !!busy} onClick={async () => { if (desc.trim()) { await onAdd(desc, priority); setDesc(''); await load() } }}>
              Raise Issue
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
