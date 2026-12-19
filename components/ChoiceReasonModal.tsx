'use client'
// A small popup: pick one of a few choices and give a reason
// (FOB rejected: full batch / waiting part · faulty FOB taka: only the taka / full batch).
import { useState } from 'react'

export default function ChoiceReasonModal({ title, info, options, saving, confirmLabel, onClose, onConfirm }: {
  title: string
  info: React.ReactNode
  options: { key: string; label: string; desc: string }[]
  saving: boolean
  confirmLabel: string
  onClose: () => void
  onConfirm: (key: string, reason: string) => void
}) {
  const [pick, setPick] = useState(options[0]?.key || '')
  const [reason, setReason] = useState('')
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 500 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">{title}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '10px 14px', marginBottom: 14, fontSize: 13 }}>{info}</div>
        <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
          {options.map(o => (
            <label key={o.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 8, cursor: 'pointer',
              border: `2px solid ${pick === o.key ? 'var(--accent)' : 'var(--border-medium)'}`, background: pick === o.key ? 'var(--accent-light)' : 'var(--bg-primary)' }}>
              <input type="radio" checked={pick === o.key} onChange={() => setPick(o.key)} style={{ width: 'auto', marginTop: 3 }} />
              <span><b style={{ fontSize: 13 }}>{o.label}</b><span style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)' }}>{o.desc}</span></span>
            </label>
          ))}
        </div>
        <div className="form-group" style={{ marginBottom: 14 }}>
          <label>Reason *</label>
          <textarea value={reason} rows={3} autoFocus placeholder="Why is it going to repair?" onChange={e => setReason(e.target.value)} />
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!reason.trim() || saving || !pick} onClick={() => onConfirm(pick, reason.trim())}>{saving ? 'Saving…' : confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}
