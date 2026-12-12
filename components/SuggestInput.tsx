'use client'
// SuggestInput — a type-ahead box: nothing shows until the user types, then a
// short list of matches (best first: starts with → word starts with →
// anywhere) with the typed part in bold. ↑ ↓ to move, Enter to pick, Esc to close.
// Used on Lab → Indent (Request Given By, Party Name).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface SuggestOption { key: string; label: string; sub?: string; search?: string }

function rank(o: SuggestOption, q: string): number {
  const l = o.label.toLowerCase()
  if (l.startsWith(q)) return 0
  if (l.split(/[\s.\-/(]+/).some(w => w.startsWith(q))) return 1
  if (l.includes(q)) return 2
  if ((o.search || o.sub || '').toLowerCase().includes(q)) return 3
  return -1
}

function Highlight({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q) : -1
  if (i < 0) return <>{text}</>
  return <>{text.slice(0, i)}<strong style={{ color: 'var(--accent)' }}>{text.slice(i, i + q.length)}</strong>{text.slice(i + q.length)}</>
}

export default function SuggestInput({ value, onChange, onPick, options, placeholder, minChars = 1, maxItems = 8, noMatch, autoFocus, invalid }: {
  value: string
  onChange: (text: string) => void
  onPick: (o: SuggestOption) => void
  options: SuggestOption[]
  placeholder?: string
  minChars?: number
  maxItems?: number
  noMatch?: React.ReactNode          // shown in the list when nothing matches (omit = list hidden)
  autoFocus?: boolean
  invalid?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  // the list is drawn on top of the page (a popup window would cut it off)
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number } | null>(null)
  const q = value.trim().toLowerCase()
  const matches = useMemo(() => {
    if (q.length < minChars) return []
    return options.map(o => ({ o, r: rank(o, q) })).filter(x => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.o.label.localeCompare(b.o.label)).slice(0, maxItems).map(x => x.o)
  }, [options, q, minChars, maxItems])
  useEffect(() => { setHi(0) }, [q])
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }) }, [hi])
  const exact = matches.length === 1 && matches[0].label.toLowerCase() === q
  const show = open && q.length >= minChars && !exact && (matches.length > 0 || !!noMatch)

  useLayoutEffect(() => {
    if (!show) { setPos(null); return }
    const place = () => {
      const r = boxRef.current?.getBoundingClientRect(); if (!r) return
      const below = window.innerHeight - r.bottom - 8, above = r.top - 8
      const up = below < 200 && above > below
      setPos({ left: r.left, width: r.width, maxH: Math.min(280, up ? above : below),
        ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
    }
    place()
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [show, matches.length])

  const pick = (o: SuggestOption) => { onPick(o); setOpen(false) }
  return (
    <div ref={boxRef} style={{ position: 'relative' }}>
      <input value={value} placeholder={placeholder} autoFocus={autoFocus} autoComplete="off" spellCheck={false}
        onChange={e => { onChange(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={e => {
          if (!show || !matches.length) { if (e.key === 'Escape') setOpen(false); return }
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(matches.length - 1, h + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
          else if (e.key === 'Enter' || e.key === 'Tab') { if (matches[hi]) { if (e.key === 'Enter') e.preventDefault(); pick(matches[hi]) } }
          else if (e.key === 'Escape') setOpen(false)
        }}
        style={invalid ? { borderColor: '#F59E0B' } : undefined} />
      {show && pos && typeof document !== 'undefined' && createPortal(
        <div ref={listRef} onMouseDown={e => e.preventDefault()}
          style={{ position: 'fixed', left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, zIndex: 2000, maxHeight: pos.maxH, overflowY: 'auto',
            background: 'var(--bg-primary)', border: '1px solid var(--border-medium, #D1D5DB)', borderRadius: 8,
            boxShadow: '0 10px 28px rgba(0,0,0,0.16)', padding: 4 }}>
          {matches.map((o, i) => (
            <div key={o.key} data-i={i} onMouseEnter={() => setHi(i)} onClick={() => pick(o)}
              style={{ padding: '7px 10px', borderRadius: 6, cursor: 'pointer', background: i === hi ? 'var(--bg-secondary, #F3F4F6)' : 'transparent' }}>
              <div style={{ fontSize: 13, color: 'var(--text-primary)' }}><Highlight text={o.label} q={q} /></div>
              {o.sub && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 1 }}>{o.sub}</div>}
            </div>
          ))}
          {!matches.length && noMatch && <div style={{ padding: '8px 10px', fontSize: 12, color: 'var(--text-tertiary)' }}>{noMatch}</div>}
        </div>, document.body
      )}
    </div>
  )
}
