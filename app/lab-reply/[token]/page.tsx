'use client'
// /lab-reply/<token> — the branch person's reply page, opened from the WhatsApp
// link the Lab sends. No login: the token opens ONE issue only
// (api/lab-reply, lib/labIssues). Works on a phone.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { compressImage, fmtKB } from '@/lib/imageCompress'

const fmt = (iso: string) => {
  const d = new Date(iso); if (isNaN(d.getTime())) return ''
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export default function LabReplyPage() {
  const params = useParams<{ token: string }>()
  const token = decodeURIComponent(String(params?.token || ''))
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [sent, setSent] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const img = (p: string) => `/api/lab-reply/image?token=${encodeURIComponent(token)}&path=${encodeURIComponent(p)}`

  const load = useCallback(async () => {
    const r = await fetch(`/api/lab-reply?token=${encodeURIComponent(token)}`, { cache: 'no-store' }).then(x => x.json()).catch(() => ({ ok: false, error: 'No internet — try again.' }))
    if (!r.ok) { setError(r.error || 'This link is not valid.'); return }
    setError(''); setData(r)
  }, [token])
  useEffect(() => { load() }, [load])

  const addPhoto = async (f: File) => {
    if (photos.length >= 3) { alert('Up to 3 photos.'); return }
    try {
      setBusy('Making the photo smaller…')
      const blob = await compressImage(f)
      setBusy(`Uploading ${fmtKB(blob.size)}…`)
      const fd = new FormData()
      fd.append('token', token)
      fd.append('file', blob, blob.type === 'image/webp' ? 'photo.webp' : blob.type === 'image/png' ? 'photo.png' : 'photo.jpg')
      const r = await fetch('/api/lab-reply/image', { method: 'POST', body: fd }).then(x => x.json()).catch(() => ({ ok: false, error: 'No internet' }))
      if (!r.ok) { alert('Photo not added: ' + (r.error || '')); return }
      setPhotos(p => [...p, r.path])
    } catch (e: any) { alert(e?.message || 'Photo could not be read.') }
    finally { setBusy('') }
  }

  const send = async () => {
    if (!text.trim() && !photos.length) return
    setBusy('Sending…')
    try {
      const r = await fetch('/api/lab-reply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, body: text, images: photos }) })
        .then(x => x.json()).catch(() => ({ ok: false, error: 'No internet — try again.' }))
      if (!r.ok) { alert('Not sent: ' + (r.error || '')); return }
      setText(''); setPhotos([]); setSent(true); setTimeout(() => setSent(false), 4000)
      await load()
    } finally { setBusy('') }
  }

  const wrap: React.CSSProperties = { maxWidth: 640, margin: '0 auto', padding: '16px 14px 40px', fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif', color: '#111827' }
  if (error && !data) return (
    <div style={wrap}>
      <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 12 }}>🧪 Ginza Lab</div>
      <div style={{ background: '#FEF3C7', border: '1px solid #FCD34D', borderRadius: 10, padding: 16, fontSize: 15 }}>{error}</div>
    </div>
  )
  if (!data) return <div style={{ ...wrap, color: '#6B7280' }}>Loading…</div>

  const rq = data.request || {}
  return (
    <div style={{ background: '#F3F4F6', minHeight: '100vh' }}>
      <div style={wrap}>
        <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 2 }}>🧪 Ginza Lab — Issue {data.issue.id}</div>
        <div style={{ fontSize: 13, color: '#6B7280', marginBottom: 12 }}>For {data.name}</div>

        <div style={{ background: '#fff', borderRadius: 12, padding: '12px 14px', marginBottom: 12, boxShadow: '0 1px 3px rgba(0,0,0,0.08)' }}>
          <div style={{ fontSize: 12, color: '#6B7280' }}>Lab request {rq.id || ''}</div>
          <div style={{ fontWeight: 700, fontSize: 15, marginTop: 2 }}>{rq.party || ''}{rq.quality ? ` · ${rq.quality}` : ''}</div>
          {rq.shade && <div style={{ fontSize: 14, marginTop: 2 }}>{rq.shade}</div>}
        </div>

        <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}>
          <div style={{ fontSize: 12, color: '#991B1B', fontWeight: 700 }}>Issue raised by Lab{data.issue.raised_by ? ` (${data.issue.raised_by})` : ''} · {fmt(data.issue.created_at)}{data.issue.priority === 'High' ? ' · HIGH' : ''}</div>
          <div style={{ fontSize: 15, marginTop: 4, whiteSpace: 'pre-wrap' }}>{data.issue.description}</div>
        </div>

        {/* thread */}
        {data.messages.map((m: any) => {
          const mine = m.author_kind === 'branch'
          return (
            <div key={m.id} style={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', marginBottom: 8 }}>
              <div style={{ maxWidth: '85%', background: mine ? '#DCFCE7' : '#fff', borderRadius: 12, padding: '8px 12px', boxShadow: '0 1px 2px rgba(0,0,0,0.08)' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: mine ? '#166534' : '#1D4ED8' }}>{mine ? 'You' : `${m.author} (${m.author_kind === 'unit' ? 'Unit' : 'Lab'})`}</div>
                {m.body && <div style={{ fontSize: 15, whiteSpace: 'pre-wrap', marginTop: 2 }}>{m.body}</div>}
                {(m.images || []).length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {m.images.map((p: string) => <a key={p} href={img(p)} target="_blank" rel="noreferrer"><img src={img(p)} alt="" style={{ width: 88, height: 88, objectFit: 'cover', borderRadius: 8 }} /></a>)}
                  </div>
                )}
                <div style={{ fontSize: 10, color: '#6B7280', marginTop: 3, textAlign: 'right' }}>{fmt(m.created_at)}</div>
              </div>
            </div>
          )
        })}

        {data.closed ? (
          <div style={{ background: '#D1FAE5', border: '1px solid #6EE7B7', borderRadius: 12, padding: 14, fontSize: 15, marginTop: 10 }}>✓ {data.closedText}</div>
        ) : (
          <div style={{ background: '#fff', borderRadius: 12, padding: 12, marginTop: 12, boxShadow: '0 1px 3px rgba(0,0,0,0.08)' }}>
            {sent && <div style={{ background: '#D1FAE5', color: '#065F46', borderRadius: 8, padding: '8px 10px', fontSize: 14, marginBottom: 8 }}>✓ Reply sent to the Lab</div>}
            <textarea value={text} onChange={e => setText(e.target.value)} rows={3} placeholder="Write your reply…"
              style={{ width: '100%', boxSizing: 'border-box', fontSize: 16, padding: 10, border: '1px solid #D1D5DB', borderRadius: 8, resize: 'vertical', fontFamily: 'inherit' }} />
            {photos.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
                {photos.map(p => (
                  <div key={p} style={{ position: 'relative' }}>
                    <img src={img(p)} alt="" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8, opacity: 0.5 }} />
                    <button onClick={() => setPhotos(x => x.filter(y => y !== p))} style={{ position: 'absolute', top: 2, right: 2, border: 'none', borderRadius: 10, width: 20, height: 20, background: '#111827', color: '#fff', fontSize: 11 }}>✕</button>
                  </div>
                ))}
              </div>
            )}
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) addPhoto(f) }} />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
              <button onClick={() => fileRef.current?.click()} disabled={!!busy || photos.length >= 3}
                style={{ padding: '10px 14px', fontSize: 15, borderRadius: 8, border: '1px solid #D1D5DB', background: '#fff' }}>📷 Photo</button>
              <span style={{ flex: 1, fontSize: 12, color: '#6B7280' }}>{busy}</span>
              <button onClick={send} disabled={!!busy || (!text.trim() && !photos.length)}
                style={{ padding: '10px 20px', fontSize: 15, fontWeight: 700, borderRadius: 8, border: 'none', background: '#16A34A', color: '#fff', opacity: (!!busy || (!text.trim() && !photos.length)) ? 0.5 : 1 }}>Send</button>
            </div>
          </div>
        )}
        <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 16, textAlign: 'center' }}>This private link is only for this issue. Please don’t forward it.</div>
      </div>
    </div>
  )
}
