'use client'
// Shared pieces of the Greige pages (Register, New Entry, Lot Details,
// Orders without Greige lot): API calls, the entry form, the lots box and
// the "step" cell (done / time left / late).
import React, { useEffect, useRef, useState } from 'react'
import { getOrders } from '@/lib/db'
import PartyPicker, { PartyOption, partyKeyOf } from '@/components/PartyPicker'

export async function greigeApi(params?: Record<string, string>) {
  const qs = params ? '?' + new URLSearchParams(params).toString() : ''
  return fetch(`/api/greige${qs}`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
}
export async function greigePost(body: Record<string, any>) {
  return fetch('/api/greige', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
}

const p2 = (n: number) => String(n).padStart(2, '0')
export const fmtDT = (d: any) => { if (!d) return '-'; const x = new Date(d); return isNaN(x.getTime()) ? '-' : `${p2(x.getDate())}/${p2(x.getMonth() + 1)} ${p2(x.getHours())}:${p2(x.getMinutes())}` }
export const fmtD = (ymd: any) => { const s = String(ymd || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '-' }
export const todayYMD = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` }
export function dur(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60000), h = Math.floor(m / 60)
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`
  return `${h}h ${m % 60}m`
}
export const n2 = (v: any) => { const n = parseFloat(v); return isFinite(n) ? Math.round(n * 100) / 100 : null }

/** a Greige step: ✓ done (on time / late) · time left · late */
export function StepCell({ doneAt, doneBy, due, now }: { doneAt: any; doneBy?: any; due: any; now: number }) {
  const dueMs = due ? new Date(due).getTime() : NaN
  if (doneAt) {
    const late = isFinite(dueMs) ? new Date(doneAt).getTime() - dueMs : 0
    return <div title={doneBy ? 'by ' + doneBy : ''}><span className="spl-stg ok">✓ {fmtDT(doneAt)}</span>
      <div className="ord-tiny" style={late > 0 ? { color: '#B45309' } : undefined}>{late > 0 ? `${dur(late)} late` : 'on time'}{doneBy ? ` · ${doneBy}` : ''}</div></div>
  }
  if (!isFinite(dueMs)) return <span className="spl-stg wait">Pending</span>
  const left = dueMs - now
  return <div><span className={'spl-stg ' + (left >= 0 ? 'wait' : 'bad')}>{left >= 0 ? `${dur(left)} left` : `${dur(left)} late`}</span>
    <div className="ord-tiny">due {fmtDT(due)}</div></div>
}

const BLANK = { received_date: '', party: '', challan: '', taka: '', kg: '', qty: '', article: '', blend: '', linkedOrderId: '', notes: '' }

/** New / Edit Greige entry. inline = a card on the page (New Entry page), else a popup. */
export function EntryForm({ entry, inline, onSaved, onClose, hours }: {
  entry?: any; inline?: boolean; onSaved: (saved?: any) => void; onClose?: () => void; hours?: { lot: number; erp: number; sikka: number }
}) {
  const [form, setForm] = useState({ ...BLANK, received_date: todayYMD() })
  const [orders, setOrders] = useState<any[]>([])
  const [partyOpts, setPartyOpts] = useState<PartyOption[]>([])
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (entry) setForm({ received_date: String(entry.received_date || '').slice(0, 10) || todayYMD(), party: entry.party || '', challan: entry.challan_no || '',
      taka: entry.no_of_taka != null ? String(entry.no_of_taka) : '', kg: entry.kg != null ? String(entry.kg) : '', qty: entry.qty != null ? String(entry.qty) : '',
      article: entry.article || '', blend: entry.blend || '', linkedOrderId: entry.linked_order_id || '', notes: entry.notes || '' })
  }, [entry])
  // party list: Customer Master + names used on orders (most used = orders in the last 30 days)
  useEffect(() => {
    Promise.all([
      getOrders().catch(() => ({ data: [] })),
      fetch('/api/customers', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ data: [] })),
    ]).then(([or, cu]: any[]) => {
      const all = (or?.data || []) as any[]
      setOrders(all.filter(o => !['done', 'cancelled'].includes(o.status)))
      const since = Date.now() - 30 * 86400000
      const uses = new Map<string, number>(), seen = new Map<string, string>()
      for (const o of all) {
        const k = partyKeyOf(o.party); if (!k) continue
        if (!seen.has(k)) seen.set(k, String(o.party).trim().replace(/\s+/g, ' '))
        if (new Date(o.created_at).getTime() >= since) uses.set(k, (uses.get(k) || 0) + 1)
      }
      const opts: PartyOption[] = []
      const inMaster = new Set<string>()
      for (const c of (cu?.data || []) as any[]) {
        const k = partyKeyOf(c.name); if (!k || inMaster.has(k)) continue
        inMaster.add(k); opts.push({ name: String(c.name).trim(), inMaster: true, uses: uses.get(k) || 0 })
      }
      for (const [k, name] of seen) if (!inMaster.has(k)) opts.push({ name, inMaster: false, uses: uses.get(k) || 0 })
      setPartyOpts(opts)
    })
  }, [])
  const set = (k: keyof typeof BLANK, v: string) => setForm(p => ({ ...p, [k]: v }))
  const linkOrder = (orderId: string) => {
    const o = orders.find(x => x.id === orderId)
    setForm(p => ({ ...p, linkedOrderId: orderId, party: p.party || o?.party || '', article: p.article || o?.article || '', blend: p.blend || o?.blend || '' }))
  }
  const save = async () => {
    if (!form.party.trim() || !form.challan.trim() || !(parseInt(form.taka) > 0)) { alert('Party Name, Challan No. and No. of Taka are required.'); return }
    if (!(parseFloat(form.kg) > 0) && !(parseFloat(form.qty) > 0)) { alert('Enter either Qty (Kg) or Qty (Meter) — at least one is required.'); return }
    setSaving(true)
    try {
      const res = await greigePost(entry ? { action: 'update_entry', id: entry.id, ...form } : { action: 'create_entry', ...form })
      if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return }
      if (!entry) setForm({ ...BLANK, received_date: todayYMD() })
      onSaved(res.data)
    } finally { setSaving(false) }
  }
  const fy = (() => { const s = form.received_date; if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return ''; const y = +s.slice(0, 4), m = +s.slice(5, 7), a = m >= 4 ? y : y - 1; return `${String(a % 100).padStart(2, '0')}-${String((a + 1) % 100).padStart(2, '0')}` })()

  const body = (
    <>
      <div className="form-grid" style={{ marginBottom: 12 }}>
        <div className="form-group"><label>Received date *</label>
          <input type="date" value={form.received_date} max={todayYMD()} onChange={e => set('received_date', e.target.value)} />
          <span style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>financial year {fy || '-'} — lot numbers start from 1 every April</span></div>
        <div className="form-group"><label>Party Name *</label>
          <PartyPicker value={form.party} onChange={v => set('party', v)} options={partyOpts} /></div>
        <div className="form-group"><label>Challan No. *</label><input value={form.challan} placeholder="e.g. GRP/0099/12/26" onChange={e => set('challan', e.target.value)} /></div>
        <div className="form-group"><label>No. of Taka *</label><input type="number" min="1" value={form.taka} placeholder="e.g. 30" onChange={e => set('taka', e.target.value)} /></div>
        <div className="form-group"><label>Qty (Kg)</label><input type="number" min="0" step="0.01" value={form.kg} placeholder="e.g. 250" onChange={e => set('kg', e.target.value)} /></div>
        <div className="form-group"><label>Qty (Meter)</label><input type="number" min="0" step="0.01" value={form.qty} placeholder="e.g. 1200" onChange={e => set('qty', e.target.value)} /></div>
        <div className="form-group"><label>Article</label><input value={form.article} placeholder="e.g. VISCOSE SUPER 30S" onChange={e => set('article', e.target.value)} /></div>
        <div className="form-group"><label>Blend</label><input value={form.blend} placeholder="e.g. 100% Viscose" onChange={e => set('blend', e.target.value)} /></div>
        <div className="form-group"><label>Link to order (optional)</label>
          <select value={form.linkedOrderId} onChange={e => linkOrder(e.target.value)}>
            <option value="">— Not linked —</option>
            {orders.map(o => <option key={o.id} value={o.id}>{o.order_number} · {o.party} · {o.article} · {o.color}</option>)}
          </select></div>
        <div className="form-group"><label>Notes</label><input value={form.notes} onChange={e => set('notes', e.target.value)} /></div>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 12 }}>
        * Qty: Kg or Meter, at least one. The same challan can't be entered twice for one party in a financial year.
        {hours ? ` Lot no. within ${hours.lot} h · ERP and Sikka within ${hours.erp} / ${hours.sikka} h (Sundays and holidays not counted).` : ''}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : entry ? '✓ Save changes' : '✓ Save Entry'}</button>
        {!entry && <button onClick={() => setForm({ ...BLANK, received_date: todayYMD() })}>Reset</button>}
        {onClose && <button onClick={onClose}>Cancel</button>}
      </div>
    </>
  )
  if (inline) return <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '16px 18px', marginBottom: 14 }}>{body}</div>
  return (
    <div className="modal-overlay" onClick={() => !saving && onClose?.()}>
      <div className="modal" style={{ maxWidth: 760 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">{entry ? `Edit entry — ${entry.challan_no}` : 'New Greige entry'}</span>
          <button className="small" onClick={() => onClose?.()}>✕</button>
        </div>
        {body}
      </div>
    </div>
  )
}

// A lot's share of the entry's Kg / Meter by its taka (lot kg = lot taka ÷ entry taka × entry kg)
function lotShare(taka: string, entryTaka: number, entryKg: number | null, entryQty: number | null) {
  const t = parseInt(taka)
  if (!t || !entryTaka) return { kg: null as number | null, qty: null as number | null }
  const r = t / entryTaka
  return { kg: entryKg != null ? Math.round(entryKg * r * 100) / 100 : null, qty: entryQty != null ? Math.round(entryQty * r * 100) / 100 : null }
}

/** Lot allocation for one entry: lot numbers + taka (replaces the entry's lots) */
export function LotsModal({ entry, onSaved, onClose }: { entry: any; onSaved: () => void; onClose: () => void }) {
  const [rows, setRows] = useState<{ lotNumber: string; taka: string }[]>(() => {
    const ex = (entry.lots || []) as any[]
    return ex.length ? ex.map(l => ({ lotNumber: l.lot_number || '', taka: l.taka != null ? String(l.taka) : '' })) : [{ lotNumber: '', taka: '' }]
  })
  const [saving, setSaving] = useState(false)
  // Enter: Lot number → its Taka · Taka → next row (a new row on the last one)
  const boxes = useRef<Record<string, HTMLInputElement | null>>({})
  const [focusRow, setFocusRow] = useState<number | null>(null)
  useEffect(() => { if (focusRow != null) { boxes.current['lot' + focusRow]?.focus(); setFocusRow(null) } }, [focusRow, rows.length])
  const onEnter = (i: number, field: 'lot' | 'taka') => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (field === 'lot') { boxes.current['taka' + i]?.focus(); return }
    if (i < rows.length - 1) { boxes.current['lot' + (i + 1)]?.focus(); return }
    setRows(p => [...p, { lotNumber: '', taka: '' }]); setFocusRow(i + 1)
  }
  const entryTaka = parseInt(entry.no_of_taka) || 0
  const entryKg = entry.kg != null && entry.kg !== '' ? parseFloat(entry.kg) : null
  const entryQty = entry.qty != null && entry.qty !== '' ? parseFloat(entry.qty) : null
  const total = rows.reduce((s, r) => s + (parseInt(r.taka) || 0), 0)
  const upd = (i: number, k: 'lotNumber' | 'taka', v: string) => setRows(p => p.map((r, j) => j === i ? { ...r, [k]: v } : r))
  const save = async () => {
    const clean = rows.map(r => {
      const sh = r.taka.trim() ? lotShare(r.taka, entryTaka, entryKg, entryQty) : { kg: null, qty: null }
      return { lotNumber: r.lotNumber.trim(), taka: r.taka.trim() ? parseInt(r.taka) : null, kg: sh.kg, qty: sh.qty }
    }).filter(r => r.lotNumber)
    if (!clean.length) { alert('Enter at least one Lot Number.'); return }
    if (clean.some(l => l.taka != null) && total !== entryTaka && !confirm(`Entered taka (${total}) doesn't match this entry's total taka (${entryTaka}). Save anyway?`)) return
    setSaving(true)
    try {
      const res = await greigePost({ action: 'create_lots_bulk', entryId: entry.id, lots: clean })
      if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return }
      onSaved()
    } finally { setSaving(false) }
  }
  return (
    <div className="modal-overlay" onClick={() => !saving && onClose()}>
      <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Lot numbers — {entry.challan_no}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ background: 'var(--bg-secondary)', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13 }}>
          <strong>{entry.party}</strong> · {entryTaka} taka{entryKg != null ? ` · ${entryKg} kg` : ''} · financial year <strong>{entry.fin_year || '-'}</strong>
          <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 3 }}>A lot number can be used once in a financial year. A letter after it (10766 C) is a part of the same lot.</div>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 6, fontSize: 11, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase' }}>
          <div style={{ flex: 1 }}>Lot number</div><div style={{ width: 90 }}>Taka</div><div style={{ width: 28 }} />
        </div>
        {rows.map((r, i) => {
          const sh = r.taka.trim() ? lotShare(r.taka, entryTaka, entryKg, entryQty) : { kg: null, qty: null }
          return (
            <div key={i} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input ref={el => { boxes.current['lot' + i] = el }} onKeyDown={onEnter(i, 'lot')} value={r.lotNumber} placeholder="e.g. 13365" autoFocus={i === 0} onChange={e => upd(i, 'lotNumber', e.target.value)}
                  style={{ flex: 1, padding: '7px 10px', fontSize: 13, border: '1px solid var(--border-medium)', borderRadius: 6 }} />
                <input ref={el => { boxes.current['taka' + i] = el }} onKeyDown={onEnter(i, 'taka')} type="number" min="0" value={r.taka} placeholder="Taka" onChange={e => upd(i, 'taka', e.target.value)}
                  style={{ width: 90, padding: '7px 10px', fontSize: 13, border: '1px solid var(--border-medium)', borderRadius: 6 }} />
                <button className="xs" onClick={() => setRows(p => p.filter((_, j) => j !== i))} disabled={rows.length === 1} style={{ opacity: rows.length === 1 ? 0.3 : 1 }}>✕</button>
              </div>
              {(sh.kg != null || sh.qty != null) && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 3 }}>
                → {[sh.kg != null ? `${sh.kg} kg` : '', sh.qty != null ? `${sh.qty} m` : ''].filter(Boolean).join(' / ')} (by taka)</div>}
            </div>
          )
        })}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <button className="small" onClick={() => { setRows(p => [...p, { lotNumber: '', taka: '' }]); setFocusRow(rows.length) }}>+ Add another lot</button>
          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>⏎ Enter: lot no. → taka → next row</span>
        </div>
        <div style={{ padding: '8px 12px', borderRadius: 6, marginBottom: 12, fontSize: 13, fontWeight: 600,
          background: total === entryTaka ? 'var(--success-light)' : 'var(--warning-light)', color: total === entryTaka ? 'var(--success)' : 'var(--warning)' }}>
          Entered so far: {total} / {entryTaka} taka
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : '✓ Save lots'}</button>
        </div>
      </div>
    </div>
  )
}

/** one remark, then a POST (Recheck a lot, Close a report row …) */
export function RemarkModal({ title, info, label, okText, note, onSave, onClose }: {
  title: string; info?: React.ReactNode; label: string; okText: string; note?: string; onSave: (remark: string) => Promise<boolean>; onClose: () => void
}) {
  const [remark, setRemark] = useState('')
  const [saving, setSaving] = useState(false)
  const go = async () => {
    if (!remark.trim()) { alert('Write a remark.'); return }
    setSaving(true)
    try { if (await onSave(remark.trim())) onClose() } finally { setSaving(false) }
  }
  return (
    <div className="modal-overlay" onClick={() => !saving && onClose()}>
      <div className="modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">{title}</span><button className="small" onClick={onClose}>✕</button></div>
        {info && <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>{info}</div>}
        <div className="form-group" style={{ marginBottom: 10 }}><label>{label}</label>
          <textarea autoFocus rows={3} value={remark} onChange={e => setRemark(e.target.value)} style={{ width: '100%' }} /></div>
        {note && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 10 }}>{note}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="primary" onClick={go} disabled={saving}>{saving ? 'Saving…' : okText}</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}
