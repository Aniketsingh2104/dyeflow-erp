'use client'
// SheetCell — an Excel-like cell: it is always a box you can click and type
// in. Enter / ↓ saves and goes to the same column in the next row, ↑ the row
// above, Tab moves across, Esc puts the old value back, leaving the cell saves.
// kind="date": type 12/12/2026, 12/12/26, 12-12, 1212 or just 15;
// shown dd/mm/yyyy, saved as YYYY-MM-DD. Typed without a year (or as a day
// only) it becomes the date CLOSEST to today — "5-1" typed in December is
// 5 January next year. A date more than 60 days back or more than a year
// ahead turns the cell amber and has to be confirmed with a second Enter.
import { useEffect, useRef, useState } from 'react'

const pad = (n: number) => String(n).padStart(2, '0')
export const ymdToDmy = (v?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '')
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (v || '')
}
/** typed text → 'YYYY-MM-DD', '' (cleared) or null (not a date) */
export function parseDmy(text: string, today = new Date()): string | null {
  const t = text.trim()
  if (!t) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return valid(+t.slice(0, 4), +t.slice(5, 7), +t.slice(8, 10))
  let d: number, m: number | null = null, y: number | null = null
  const parts = t.split(/[\/\-. ]+/).filter(Boolean)
  if (parts.length >= 2) {
    if (!parts.every(p => /^\d+$/.test(p))) return null
    d = +parts[0]; m = +parts[1]; if (parts[2]) y = +parts[2]
  } else if (/^\d+$/.test(t)) {
    if (t.length <= 2) d = +t
    else if (t.length === 4) { d = +t.slice(0, 2); m = +t.slice(2, 4) }
    else if (t.length === 6 || t.length === 8) { d = +t.slice(0, 2); m = +t.slice(2, 4); y = +t.slice(4) }
    else return null
  } else return null
  if (y !== null) return valid(y < 100 ? y + 2000 : y, m!, d)
  // no year typed → the possible dates around today; the closest one wins
  const ty = today.getFullYear(), tm = today.getMonth() + 1
  const tries: Array<[number, number]> = m !== null
    ? [[ty - 1, m], [ty, m], [ty + 1, m]]
    : [-1, 0, 1].map(k => { const x = new Date(ty, tm - 1 + k, 1); return [x.getFullYear(), x.getMonth() + 1] as [number, number] })
  const base = new Date(ty, tm - 1, today.getDate()).getTime()
  let best: string | null = null, bestGap = Infinity
  for (const [yy, mm] of tries) {
    const v = valid(yy, mm, d)
    if (!v) continue
    const gap = Math.abs(new Date(yy, mm - 1, d).getTime() - base)
    if (gap < bestGap || (gap === bestGap && best !== null && v > best)) { best = v; bestGap = gap }
  }
  return best
}
function valid(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null
}
/** '' when the date looks normal, else why it is odd ("343 days ago") */
export function oddDate(ymd: string, today = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return ''
  const days = Math.round((new Date(+m[1], +m[2] - 1, +m[3]).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000)
  if (days < -60) return `${-days} days ago`
  if (days > 365) return `${days} days ahead`
  return ''
}

export default function SheetCell({ value, onSave, column, kind = 'text', placeholder = '', width = 110, disabled, maxLength = 60 }: {
  value?: string | null
  onSave: (v: string) => Promise<boolean>      // true = saved
  column: string                               // same column in other rows (for ↑ ↓)
  kind?: 'text' | 'date'
  placeholder?: string
  width?: number
  disabled?: boolean
  maxLength?: number
}) {
  const show = (v?: string | null) => kind === 'date' ? ymdToDmy(v) : (v || '')
  const [text, setText] = useState(show(value))
  const [state, setState] = useState<'idle' | 'saving' | 'bad' | 'saved' | 'warn'>('idle')
  const [focused, setFocused] = useState(false)
  const [hover, setHover] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  const saved = useRef(value || '')
  const skipBlur = useRef(false)
  const okOdd = useRef('')                     // odd date the user already confirmed
  const [warn, setWarn] = useState<{ text: string; x: number; y: number } | null>(null)
  useEffect(() => { if (document.activeElement !== ref.current) { setText(show(value)); saved.current = value || '' } }, [value]) // eslint-disable-line

  // Checks the value at once and lets the cursor move on straight away; the
  // save runs in the background (green flash when done, red + old value kept
  // for a retry if it fails). Returns false only for a value that isn't valid.
  const save = (): boolean => {
    const next = kind === 'date' ? parseDmy(text) : text.trim()
    if (next === null) { setState('bad'); return false }
    if (next === (saved.current || '')) { setText(show(next)); setWarn(null); if (state !== 'saving') setState('idle'); return true }
    if (kind === 'date' && next && okOdd.current !== next) {
      const odd = oddDate(next)
      if (odd) {      // ask once: amber cell + note; the same Enter again keeps it
        okOdd.current = next
        const b = ref.current?.getBoundingClientRect()
        setText(show(next)); setState('warn')
        setWarn({ text: `${show(next)} is ${odd} — press Enter again to keep it, Esc to cancel`, x: b?.left || 0, y: (b?.bottom || 0) + 4 })
        setTimeout(() => setWarn(null), 7000)
        return false
      }
    }
    setWarn(null)
    const prev = saved.current
    saved.current = next; setText(show(next)); setState('saving')
    onSave(next).then(ok => {
      if (!ok) { saved.current = prev; setState('bad'); return }
      setState(s => s === 'saving' ? 'saved' : s)
      setTimeout(() => setState(s => s === 'saved' ? 'idle' : s), 900)
    }, () => { saved.current = prev; setState('bad') })
    return true
  }
  const move = (dir: 1 | -1) => {
    const all = Array.from(document.querySelectorAll<HTMLInputElement>(`input[data-sheetcol="${column}"]`))
    const to = all[all.indexOf(ref.current!) + dir]
    if (to) { skipBlur.current = true; to.focus(); to.select() }
  }
  const border = state === 'bad' ? '#DC2626' : state === 'warn' ? '#D97706' : state === 'saved' ? '#16A34A' : state === 'saving' ? '#93C5FD' : focused ? 'var(--accent, #2563EB)' : hover ? 'var(--border-medium, #D1D5DB)' : 'var(--border-light, #E5E7EB)'
  return (<>
    {warn && <span style={{ position: 'fixed', left: warn.x, top: warn.y, zIndex: 9999, background: '#92400E', color: '#fff', fontSize: 11, fontWeight: 600, padding: '5px 9px', borderRadius: 5, boxShadow: '0 4px 12px rgba(0,0,0,0.2)', whiteSpace: 'nowrap', pointerEvents: 'none' }}>⚠ {warn.text}</span>}
    <input ref={ref} data-sheetcol={column} value={text} disabled={disabled} maxLength={maxLength}
      placeholder={placeholder}
      title={kind === 'date' ? 'Type the date: 12/12/2026 · 12/12 · 1212 · 15 (no year = the date closest to today) — Enter / ↓ next row · Esc cancel' : 'Type · Enter / ↓ next row · ↑ previous row · Esc cancel'}
      onFocus={e => { setFocused(true); e.target.select(); setState(s => s === 'saved' ? 'idle' : s) }}
      onChange={e => { setText(e.target.value); okOdd.current = ''; setWarn(null); if (state === 'bad' || state === 'warn') setState('idle') }}
      onBlur={() => { setFocused(false); if (skipBlur.current) { skipBlur.current = false; return } save() }}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); if (save()) move(1) }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (save()) move(-1) }
        else if (e.key === 'Escape') { setText(show(saved.current)); setState('idle'); setWarn(null); okOdd.current = ''; skipBlur.current = true; ref.current?.blur() }
      }}
      style={{ width, fontSize: 12, padding: '5px 7px', borderRadius: 3, outline: 'none', fontWeight: text ? 700 : 400,
        border: `1px solid ${border}`, background: state === 'bad' ? '#FEF2F2' : state === 'warn' ? '#FEF3C7' : focused ? 'var(--bg-primary, #fff)' : 'transparent',
        boxShadow: focused ? '0 0 0 2px rgba(37,99,235,0.15)' : 'none', cursor: 'text' }}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} />
  </>)
}
