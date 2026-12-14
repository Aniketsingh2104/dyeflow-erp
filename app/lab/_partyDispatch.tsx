'use client'
// Dispatch to Party popup: the unit (or Lab for it) sends a lab dip on to the
// party — courier details, optional courier slip photo, and other lab dips of
// the SAME party ticked into the same parcel. Used on Lab Submitted, the
// Dispatch to Party page and My work today.
import { useEffect, useRef, useState } from 'react'
import { labApi, labPost } from './_shared'
import { compressImage, imageUrl, fmtKB } from '@/lib/imageCompress'

const MODES = ['Courier', 'Transport', 'By hand', 'Own staff', 'Other']
const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const ymdBack = (n: number) => { const d = new Date(Date.now() - n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export default function PartyDispatchModal({ request, onClose, onSaved }: {
  request: { id: string; party?: string | null; shade_pantone?: string | null; shade?: string | null }
  onClose: () => void
  onSaved: (res: { id: string; ids: string[]; at: string; by: string | null }) => void
}) {
  const [f, setF] = useState({ date: todayYmd(), mode: '', courier: '', docketNo: '', cards: '1', contact: '', remark: '' })
  const [slip, setSlip] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [cands, setCands] = useState<any[] | null>(null)
  const [also, setAlso] = useState<Set<string>>(new Set())
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    labApi({ type: 'party_candidates', id: request.id }).then(j => setCands(j.ok ? j.data || [] : [])).catch(() => setCands([]))
  }, [request.id])
  useEffect(() => { setF(p => ({ ...p, cards: String(1 + also.size) })) }, [also])
  const set = (k: string, v: string) => { setF(p => ({ ...p, [k]: v })); setMsg('') }
  const addSlip = async (file: File) => {
    try {
      setBusy('Making the photo smaller…')
      const blob = await compressImage(file)
      setBusy(`Uploading ${fmtKB(blob.size)}…`)
      const fd = new FormData()
      fd.append('folder', 'party')
      fd.append('file', blob, blob.type === 'image/webp' ? 'slip.webp' : blob.type === 'image/png' ? 'slip.png' : 'slip.jpg')
      const r = await fetch('/api/lab/image', { method: 'POST', body: fd }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!r.ok) { setMsg('Photo not added: ' + (r.error || '')); return }
      setSlip(r.path)
    } catch (e: any) { setMsg(e?.message || 'Photo could not be read.') }
    finally { setBusy('') }
  }
  const save = async () => {
    if (!f.mode) { setMsg('Choose how it is sent.'); return }
    if ((f.mode === 'Courier' || f.mode === 'Transport') && !f.courier.trim()) { setMsg(`Type the ${f.mode.toLowerCase()} name.`); return }
    if (busy) return
    setBusy('Saving…'); setMsg('')
    try {
      const res = await labPost({ action: 'party_dispatch', id: request.id, alsoIds: [...also], ...f, slipImage: slip })
      if (!res.ok) { setMsg(res.error || 'Not saved'); return }
      onSaved(res)
    } finally { setBusy('') }
  }
  const lbl = f.mode === 'Courier' ? 'Courier name *' : f.mode === 'Transport' ? 'Transport name *' : f.mode === 'By hand' || f.mode === 'Own staff' ? 'Person who took it' : 'Name'
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">🚚 Dispatch to party — {request.id}</span><button className="small" onClick={onClose}>✕</button></div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '8px 12px', marginBottom: 12, fontSize: 13 }}>
          <b>{request.party || '-'}</b> · {request.shade_pantone || request.shade || '-'}
        </div>
        <div className="form-grid" style={{ marginBottom: 10 }}>
          <div className="form-group"><label>Dispatch date *</label>
            <input type="date" value={f.date} min={ymdBack(7)} max={todayYmd()} onChange={e => set('date', e.target.value)} /></div>
          <div className="form-group"><label>Sent by *</label>
            <select value={f.mode} onChange={e => set('mode', e.target.value)}><option value="">Choose</option>{MODES.map(m => <option key={m} value={m}>{m}</option>)}</select></div>
          <div className="form-group"><label>{lbl}</label>
            <input value={f.courier} placeholder={f.mode === 'Courier' ? 'e.g. DTDC' : 'Optional'} onChange={e => set('courier', e.target.value)} /></div>
          <div className="form-group"><label>Docket / LR / AWB no.</label>
            <input value={f.docketNo} placeholder="Optional" onChange={e => set('docketNo', e.target.value)} /></div>
          <div className="form-group"><label>No. of cards</label>
            <input type="number" min="1" value={f.cards} onChange={e => set('cards', e.target.value)} /></div>
          <div className="form-group"><label>Party contact person</label>
            <input value={f.contact} placeholder="Optional" onChange={e => set('contact', e.target.value)} /></div>
        </div>
        <div className="form-group" style={{ marginBottom: 10 }}><label>Remark</label>
          <input value={f.remark} placeholder="Optional" onChange={e => set('remark', e.target.value)} /></div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
            onChange={e => { const x = e.target.files?.[0]; e.target.value = ''; if (x) addSlip(x) }} />
          <button className="small" disabled={!!busy} onClick={() => fileRef.current?.click()}>{slip ? '🔁 Change slip photo' : '📷 Courier slip photo'}</button>
          {slip && <a href={imageUrl(slip)} target="_blank" rel="noreferrer"><img src={imageUrl(slip)} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 4 }} /></a>}
          {slip && <button className="xs" onClick={() => setSlip('')}>Remove</button>}
          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{busy && busy !== 'Saving…' ? busy : 'optional'}</span>
        </div>

        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>Also in this parcel <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>— other lab dips of the same party, not sent to the party yet</span></div>
        <div style={{ maxHeight: 160, overflow: 'auto', border: '1px solid var(--border-light)', borderRadius: 8, padding: 6, marginBottom: 10 }}>
          {cands === null ? <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Loading…</div>
            : cands.length === 0 ? <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>No other lab dip of this party is waiting.</div>
            : cands.map(c => <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, padding: '3px 2px', cursor: 'pointer' }}>
                <input type="checkbox" style={{ width: 'auto', margin: 0 }} checked={also.has(c.id)} onChange={e => setAlso(p => { const n = new Set(p); e.target.checked ? n.add(c.id) : n.delete(c.id); return n })} />
                <b>{c.id}</b> {c.shade}{c.labNo ? ` · Lab No ${c.labNo}` : ''}
                <span style={{ marginLeft: 'auto', color: c.received ? 'var(--success)' : 'var(--text-tertiary)' }}>{c.received ? 'received' : c.sent ? 'sent by Lab' : 'not sent by Lab'}</span>
              </label>)}
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 8 }}>A lab dip not yet marked "Received" is marked Received with this dispatch.</div>
        {msg && <div style={{ fontSize: 12, color: '#B91C1C', fontWeight: 600, marginBottom: 8 }}>⚠ {msg}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!!busy} onClick={save}>{busy === 'Saving…' ? 'Saving…' : `✓ Save dispatch${also.size ? ` (${1 + also.size} lab dips)` : ''}`}</button>
        </div>
      </div>
    </div>
  )
}
