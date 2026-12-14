'use client'
// New Request grid (Lab Indent): many shades of one indent in one popup.
// Top: what is the same for every shade (Yarn Design, Fastness, Fastness
// Remark, Light Source, Other Remark). Below: one line per shade; a line's own
// value overrides the top only where it is filled in.
// Enter in a Shade cell → next line (a new one when on the last) · paste a
// column from Excel into a Shade cell → one line per row. Not more lines than
// the indent has LabDIP left. A shade typed twice (in the grid, or already
// requested on this indent) is marked amber and needs a second click on Save.
import { useMemo, useRef, useState } from 'react'
import { labPost, LAB_FASTNESS_TYPES, LAB_LIGHT_SOURCE } from './_shared'
import { useIsPhone } from '@/components/useIsPhone'

type Common = { yarnDesign: string; fastnessType: string; fastnessRemark: string; lightSource: string; lightSourceOther: string; otherRemark: string }
type Line = { shadePantone: string; yarnDesign: string; fastnessType: string; fastnessRemark: string; lightSource: string; otherRemark: string }
const BLANK_COMMON: Common = { yarnDesign: '', fastnessType: '', fastnessRemark: '', lightSource: '', lightSourceOther: '', otherRemark: '' }
const blankLine = (): Line => ({ shadePantone: '', yarnDesign: '', fastnessType: '', fastnessRemark: '', lightSource: '', otherRemark: '' })
const key = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')

export default function RequestGrid({ indent, used, existingShades, onClose, onSaved }: {
  indent: any                      // { id, unit, party_name, quality, branch, num_lab_dip }
  used: number                     // requests already made on this indent
  existingShades: { id: string; shade: string }[]
  onClose: () => void
  onSaved: (ids: string[]) => void
}) {
  const total = parseInt(indent.num_lab_dip) || 0
  const left = Math.max(0, total - used)
  const [common, setCommon] = useState<Common>({ ...BLANK_COMMON })
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  const [dupOk, setDupOk] = useState('')          // the repeat list the user already agreed to
  const boxRef = useRef<HTMLDivElement>(null)
  const phone = useIsPhone()          // E3: one card per shade on a phone
  const [openLine, setOpenLine] = useState<number | null>(null)   // phone: the line whose own values are shown

  const filled = lines.filter(l => l.shadePantone.trim())
  const focusShade = (i: number) => setTimeout(() => boxRef.current?.querySelector<HTMLInputElement>(`input[data-shade="${i}"]`)?.focus(), 0)
  const setLine = (i: number, patch: Partial<Line>) => { setLines(p => p.map((l, j) => j === i ? { ...l, ...patch } : l)); setMsg('') }
  const removeLine = (i: number) => setLines(p => p.length === 1 ? [blankLine()] : p.filter((_, j) => j !== i))

  // repeats: same shade twice in the grid, or already requested on this indent
  const dups = useMemo(() => {
    const out = new Map<number, string>()
    const seen = new Map<string, number>()
    const before = new Map(existingShades.filter(x => x.shade).map(x => [key(x.shade), x.id]))
    lines.forEach((l, i) => {
      const k = key(l.shadePantone)
      if (!k) return
      if (before.has(k)) out.set(i, `already requested (${before.get(k)})`)
      else if (seen.has(k)) out.set(i, `same as line ${seen.get(k)! + 1}`)
      else seen.set(k, i)
    })
    return out
  }, [lines, existingShades])
  const dupSig = [...dups.entries()].map(([i, t]) => `${i}:${t}`).join('|')

  const onShadeKey = (e: React.KeyboardEvent<HTMLInputElement>, i: number) => {
    if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); focusShade(i - 1) }
    if (e.key !== 'Enter' && e.key !== 'ArrowDown') return
    e.preventDefault()
    if (i < lines.length - 1) { focusShade(i + 1); return }
    if (!lines[i].shadePantone.trim()) return
    if (lines.length >= left) { setMsg(`This indent has only ${left} LabDIP left.`); return }
    setLines(p => [...p, blankLine()]); focusShade(i + 1)
  }
  const onShadePaste = (e: React.ClipboardEvent<HTMLInputElement>, i: number) => {
    const text = e.clipboardData.getData('text')
    if (!/[\r\n]/.test(text.trim())) return            // one value → normal paste
    e.preventDefault()
    const vals = text.split(/\r?\n/).map(r => r.split('\t')[0].trim()).filter(Boolean)
    const next = [...lines]
    let at = i, cut = 0
    for (const v of vals) {
      if (at >= left) { cut++; continue }
      if (at < next.length) next[at] = { ...next[at], shadePantone: v }
      else next.push({ ...blankLine(), shadePantone: v })
      at++
    }
    setLines(next)
    setMsg(cut ? `${cut} pasted row(s) left out — this indent has only ${left} LabDIP left.` : `✓ ${vals.length} shades pasted`)
  }

  const save = async () => {
    setMsg('')
    if (!filled.length) { setMsg('Type at least one Shade / Pantone.'); return }
    if (filled.length > left) { setMsg(`Only ${left} LabDIP left — remove ${filled.length - left} line(s).`); return }
    const rows = filled.map(l => {
      const ls = l.lightSource || common.lightSource
      return {
        shadePantone: l.shadePantone.trim(),
        yarnDesign: (l.yarnDesign || common.yarnDesign).trim(),
        fastnessType: l.fastnessType || common.fastnessType,
        fastnessRemark: (l.fastnessRemark || common.fastnessRemark).trim(),
        lightSource: ls, lightSourceOther: ls === 'Other' ? common.lightSourceOther.trim() : '',
        otherRemark: (l.otherRemark || common.otherRemark).trim(),
      }
    })
    const miss = rows.findIndex(r => !r.yarnDesign || !r.fastnessType || !r.lightSource)
    if (miss >= 0) { setMsg(`Line ${lines.indexOf(filled[miss]) + 1}: Yarn Design, Fastness and Light Source are needed — fill them at the top (for all) or on the line.`); return }
    if (rows.some(r => r.lightSource === 'Other' && !r.lightSourceOther)) { setMsg('Type the Other Light Source at the top.'); return }
    if (dups.size && dupOk !== dupSig) { setDupOk(dupSig); setMsg(`⚠ ${dups.size} shade(s) repeated (amber). If that is right (e.g. the same shade tested twice), click Save again.`); return }
    setSaving(true)
    try {
      const res = await labPost({ action: 'create_requests', indentId: indent.id, rows })
      if (!res.ok) { setMsg('⚠ Not saved: ' + (res.error || 'Unknown error')); return }
      onSaved(res.ids || [])
    } catch { setMsg('⚠ Not saved: network error') }
    finally { setSaving(false) }
  }

  const inp: React.CSSProperties = { width: '100%', padding: '5px 7px', fontSize: 12, border: '1px solid var(--border-light)', borderRadius: 4, background: 'var(--bg-primary)', color: 'var(--text-primary)' }
  const th: React.CSSProperties = { padding: '6px 6px', fontSize: 10, fontWeight: 700, textAlign: 'left', color: 'var(--text-tertiary)', textTransform: 'uppercase', whiteSpace: 'nowrap', borderBottom: '1px solid var(--border-light)', position: 'sticky', top: 0, background: 'var(--bg-secondary)', zIndex: 1 }
  const same = (v: string) => v ? `same: ${v}` : ''
  const over = filled.length > left

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" ref={boxRef} style={{ maxWidth: 1100, width: '96vw' }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">New Lab Requests — {indent.id}</span>
          <button className="small" onClick={onClose}>✕</button>
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', background: 'var(--bg-secondary)', borderRadius: 8, padding: '8px 14px', marginBottom: 12, fontSize: 12 }}>
          <span><b>Unit:</b> {indent.unit || '-'}</span><span><b>Party:</b> {indent.party_name || '-'}</span>
          <span><b>Quality:</b> {indent.quality || '-'}</span><span><b>Branch:</b> {indent.branch || '-'}</span>
          <span style={{ marginLeft: 'auto', fontWeight: 700, color: over ? '#B91C1C' : 'var(--text-primary)' }}>
            {used} of {total} used · {left} left · adding {filled.length}
          </span>
        </div>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)', marginBottom: 6 }}>Same for every shade</div>
        <div className="form-grid" style={{ marginBottom: 12 }}>
          <div className="form-group"><label>Yarn Design *</label>
            <input value={common.yarnDesign} placeholder="Enter yarn design" onChange={e => setCommon(p => ({ ...p, yarnDesign: e.target.value }))} /></div>
          <div className="form-group"><label>Fastness Type *</label>
            <select value={common.fastnessType} onChange={e => setCommon(p => ({ ...p, fastnessType: e.target.value }))}>
              <option value="">Choose</option>{LAB_FASTNESS_TYPES.map(o => <option key={o} value={o}>{o}</option>)}
            </select></div>
          <div className="form-group"><label>Fastness Remark</label>
            <input value={common.fastnessRemark} placeholder="Optional" onChange={e => setCommon(p => ({ ...p, fastnessRemark: e.target.value }))} /></div>
          <div className="form-group"><label>Light Source *</label>
            <select value={common.lightSource} onChange={e => setCommon(p => ({ ...p, lightSource: e.target.value, lightSourceOther: e.target.value === 'Other' ? p.lightSourceOther : '' }))}>
              <option value="">Choose</option>{LAB_LIGHT_SOURCE.map(o => <option key={o} value={o}>{o}</option>)}
            </select></div>
          {common.lightSource === 'Other' && <div className="form-group"><label>Other Light Source *</label>
            <input value={common.lightSourceOther} placeholder="e.g. UV, A, F11" onChange={e => setCommon(p => ({ ...p, lightSourceOther: e.target.value }))} /></div>}
          <div className="form-group"><label>Other Remark</label>
            <input value={common.otherRemark} placeholder="Optional" onChange={e => setCommon(p => ({ ...p, otherRemark: e.target.value }))} /></div>
        </div>

        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>One line per shade</span>
          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>Enter = next line · paste a column from Excel into a Shade cell · grey = taken from the top, type to change it for that shade only</span>
        </div>
        {phone ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
          {lines.map((l, i) => { const d = dups.get(i); return (
            <div key={i} style={{ border: `1px solid ${d ? '#D97706' : 'var(--border-light)'}`, background: d ? '#FEF3C7' : i >= left ? '#FEE2E2' : 'var(--bg-primary)', borderRadius: 8, padding: 8 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-tertiary)', width: 18 }}>{i + 1}</span>
                <input data-shade={i} value={l.shadePantone} autoFocus={i === 0} placeholder="Shade / Pantone *" style={{ ...inp, fontSize: 16, padding: '9px 10px', fontWeight: 700 }}
                  onChange={e => setLine(i, { shadePantone: e.target.value })} onKeyDown={e => onShadeKey(e, i)} onPaste={e => onShadePaste(e, i)} />
                <button className="small" onClick={() => setOpenLine(o => o === i ? null : i)} title="This shade's own values">{openLine === i ? '▲' : '⋯'}</button>
                <button className="small" onClick={() => removeLine(i)}>✕</button>
              </div>
              {d && <div style={{ fontSize: 11, color: '#92400E', marginTop: 3 }}>⚠ {d}</div>}
              {openLine === i && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 6 }}>
                <input value={l.yarnDesign} placeholder={same(common.yarnDesign) || 'Yarn Design'} style={inp} onChange={e => setLine(i, { yarnDesign: e.target.value })} />
                <select value={l.fastnessType} style={inp} onChange={e => setLine(i, { fastnessType: e.target.value })}>
                  <option value="">{same(common.fastnessType) || 'Fastness'}</option>{LAB_FASTNESS_TYPES.map(o => <option key={o} value={o}>{o}</option>)}</select>
                <input value={l.fastnessRemark} placeholder={same(common.fastnessRemark) || 'Fastness remark'} style={inp} onChange={e => setLine(i, { fastnessRemark: e.target.value })} />
                <select value={l.lightSource} style={inp} onChange={e => setLine(i, { lightSource: e.target.value })}>
                  <option value="">{same(common.lightSource === 'Other' ? (common.lightSourceOther || 'Other') : common.lightSource) || 'Light source'}</option>
                  {LAB_LIGHT_SOURCE.filter(o => o !== 'Other' || common.lightSource === 'Other').map(o => <option key={o} value={o}>{o === 'Other' ? (common.lightSourceOther || 'Other') : o}</option>)}</select>
                <input value={l.otherRemark} placeholder={same(common.otherRemark) || 'Other remark'} style={{ ...inp, gridColumn: '1 / -1' }} onChange={e => setLine(i, { otherRemark: e.target.value })} />
              </div>}
            </div>) })}
        </div>
        ) : (
        <div style={{ maxHeight: '42vh', overflow: 'auto', border: '1px solid var(--border-light)', borderRadius: 8, marginBottom: 10 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 900 }}>
            <thead><tr>
              <th style={{ ...th, width: 30 }}>#</th><th style={{ ...th, minWidth: 170 }}>Shade / Pantone *</th><th style={th}>Yarn Design</th>
              <th style={{ ...th, width: 120 }}>Fastness</th><th style={th}>Fastness Remark</th><th style={{ ...th, width: 120 }}>Light Source</th><th style={th}>Other Remark</th><th style={{ ...th, width: 34 }} />
            </tr></thead>
            <tbody>
              {lines.map((l, i) => {
                const d = dups.get(i)
                return (
                  <tr key={i} style={{ background: d ? '#FEF3C7' : i >= left ? '#FEE2E2' : undefined, borderBottom: '1px solid var(--border-light)' }}>
                    <td style={{ padding: '4px 6px', fontSize: 11, color: 'var(--text-tertiary)' }}>{i + 1}</td>
                    <td style={{ padding: '4px 6px' }}>
                      <input data-shade={i} value={l.shadePantone} autoFocus={i === 0} placeholder="Shade / Pantone" style={{ ...inp, fontWeight: 700, borderColor: d ? '#D97706' : inp.border as string }}
                        onChange={e => setLine(i, { shadePantone: e.target.value })} onKeyDown={e => onShadeKey(e, i)} onPaste={e => onShadePaste(e, i)} />
                      {d && <div style={{ fontSize: 10, color: '#92400E', marginTop: 2 }}>⚠ {d}</div>}
                    </td>
                    <td style={{ padding: '4px 6px' }}><input value={l.yarnDesign} placeholder={same(common.yarnDesign)} style={inp} onChange={e => setLine(i, { yarnDesign: e.target.value })} /></td>
                    <td style={{ padding: '4px 6px' }}>
                      <select value={l.fastnessType} style={inp} onChange={e => setLine(i, { fastnessType: e.target.value })}>
                        <option value="">{same(common.fastnessType) || '—'}</option>{LAB_FASTNESS_TYPES.map(o => <option key={o} value={o}>{o}</option>)}
                      </select></td>
                    <td style={{ padding: '4px 6px' }}><input value={l.fastnessRemark} placeholder={same(common.fastnessRemark)} style={inp} onChange={e => setLine(i, { fastnessRemark: e.target.value })} /></td>
                    <td style={{ padding: '4px 6px' }}>
                      <select value={l.lightSource} style={inp} onChange={e => setLine(i, { lightSource: e.target.value })}>
                        <option value="">{same(common.lightSource === 'Other' ? (common.lightSourceOther || 'Other') : common.lightSource) || '—'}</option>
                        {LAB_LIGHT_SOURCE.filter(o => o !== 'Other' || common.lightSource === 'Other').map(o => <option key={o} value={o}>{o === 'Other' ? (common.lightSourceOther || 'Other') : o}</option>)}
                      </select></td>
                    <td style={{ padding: '4px 6px' }}><input value={l.otherRemark} placeholder={same(common.otherRemark)} style={inp} onChange={e => setLine(i, { otherRemark: e.target.value })} /></td>
                    <td style={{ padding: '4px 6px' }}><button className="xs" title="Remove line" onClick={() => removeLine(i)}>✕</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="small" disabled={lines.length >= left} onClick={() => { setLines(p => [...p, blankLine()]); focusShade(lines.length) }}>+ Add line</button>
          {msg && <span style={{ fontSize: 12, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--success)' : '#B45309' }}>{msg}</span>}
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <button onClick={onClose}>Cancel</button>
            <button className="primary" disabled={saving || !filled.length || over} onClick={save}>
              {saving ? 'Saving…' : dups.size && dupOk === dupSig ? `Save anyway (${filled.length})` : `✓ Save ${filled.length} request${filled.length === 1 ? '' : 's'}`}
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}
