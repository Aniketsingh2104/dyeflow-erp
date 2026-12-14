'use client'
// /lab-receive/<token> — "lab dips received", opened from the mail / WhatsApp
// link. No login: the token opens ONE parcel only (api/lab-receive). One tap.
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'

const fmt = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) }

export default function LabReceivePage() {
  const params = useParams<{ token: string }>()
  const token = decodeURIComponent(String(params?.token || ''))
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const r = await fetch(`/api/lab-receive?token=${encodeURIComponent(token)}`, { cache: 'no-store' }).then(x => x.json()).catch(() => ({ ok: false, error: 'No internet — try again.' }))
    if (!r.ok) { setError(r.error || 'This link is not valid.'); return }
    setError(''); setData(r)
  }, [token])
  useEffect(() => { load() }, [load])
  const received = async () => {
    setBusy(true)
    try {
      const r = await fetch('/api/lab-receive', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }).then(x => x.json()).catch(() => ({ ok: false, error: 'No internet — try again.' }))
      if (!r.ok) { alert('Not saved: ' + (r.error || '')); return }
      await load()
    } finally { setBusy(false) }
  }
  const box: React.CSSProperties = { maxWidth: 520, margin: '0 auto', padding: '20px 16px', fontFamily: 'Segoe UI, Arial, sans-serif', color: '#111827' }
  if (error) return <div style={box}><div style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>Lab dips</div><div style={{ background: '#FEF2F2', color: '#991B1B', padding: 14, borderRadius: 10, fontWeight: 600 }}>{error}</div></div>
  if (!data) return <div style={box}>Loading…</div>
  const p = data.parcel
  return (
    <div style={box}>
      <div style={{ fontSize: 12, color: '#6B7280' }}>Ginza Industries · Lab</div>
      <div style={{ fontSize: 20, fontWeight: 800, margin: '2px 0 10px' }}>Lab dips sent to {p.to || 'you'}</div>
      <div style={{ background: '#F3F4F6', borderRadius: 10, padding: 12, fontSize: 14, lineHeight: 1.6, marginBottom: 12 }}>
        <div><b>Sent:</b> {fmt(p.sent_at)}</div>
        <div><b>How:</b> {[p.mode, p.courier, p.docket_no && `Docket ${p.docket_no}`].filter(Boolean).join(' · ')}</div>
        {p.cards ? <div><b>Cards:</b> {p.cards}</div> : null}
        {p.remark ? <div><b>Remark:</b> {p.remark}</div> : null}
      </div>
      <div style={{ border: '1px solid #E5E7EB', borderRadius: 10, overflow: 'hidden', marginBottom: 16 }}>
        {data.requests.map((r: any) => <div key={r.id} style={{ padding: '10px 12px', borderBottom: '1px solid #E5E7EB', fontSize: 14 }}>
          <b>{r.id}</b> · {r.party} <div style={{ fontSize: 13, color: '#4B5563' }}>{r.quality} · {r.shade}{r.labNos.length ? ` · Lab No ${r.labNos.join(', ')}` : ''}</div>
        </div>)}
      </div>
      {p.received_at
        ? <div style={{ background: '#D1FAE5', color: '#065F46', padding: 16, borderRadius: 10, fontSize: 16, fontWeight: 800, textAlign: 'center' }}>✓ Received {fmt(p.received_at)}{p.received_by ? ` — ${p.received_by}` : ''}<div style={{ fontSize: 13, fontWeight: 500, marginTop: 4 }}>Thank you. The Lab can see it.</div></div>
        : <button onClick={received} disabled={busy} style={{ width: '100%', padding: '16px', fontSize: 18, fontWeight: 800, borderRadius: 10, border: 0, background: '#16A34A', color: '#fff', cursor: 'pointer' }}>{busy ? 'Saving…' : '✓ I have received these lab dips'}</button>}
    </div>
  )
}
