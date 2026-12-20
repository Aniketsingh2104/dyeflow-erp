'use client'
// Party name box (Greige entry form): our own list — most used first, then
// every party in Customer Master A–Z, then names used on orders that are not
// in Master — with a search box. A name that is not there can still be used
// ("new party"); it then waits on Setup → Customer Master → Parties not in Master.
// Names are compared on letters + digits only ("K.K. Tex" = "KK TEX").
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface PartyOption { name: string; inMaster: boolean; uses: number }
export const partyKeyOf = (v: any) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
type Pos = { left: number; width: number; top?: number; bottom?: number; maxH: number }

export default function PartyPicker({ value, onChange, options, placeholder = 'Select or type…', usesLabel = 'orders', allLabel = 'All parties in Customer Master', newHint = 'not in Master yet (add it later on Setup → Customer Master)', compact, noun = 'party' }: {
  value: string; onChange: (name: string) => void; options: PartyOption[]; placeholder?: string; usesLabel?: string
  allLabel?: string; newHint?: string; compact?: boolean   // the same box for other lists (Supplier, Consumable type …)
  noun?: string                                            // 'party' · 'supplier' · 'type' (search box and messages)
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [pos, setPos] = useState<Pos | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)

  const place = () => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const width = Math.min(400, window.innerWidth - 16)
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12
    const up = below < 260 && above > below
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
    setPos(up ? { left, width, bottom: window.innerHeight - r.top + 4, maxH: Math.max(200, Math.min(460, above)) }
              : { left, width, top: r.bottom + 4, maxH: Math.max(200, Math.min(460, below)) })
  }
  useEffect(() => {
    if (!open) return
    place()
    const out = (e: Event) => {
      const t = e.target as Node | null
      if (t && (box.current?.contains(t) || btn.current?.contains(t))) return
      setOpen(false)
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const scroll = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', out); document.addEventListener('keydown', key)
    window.addEventListener('scroll', scroll, true); window.addEventListener('resize', out)
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', out) }
  }, [open])   // eslint-disable-line react-hooks/exhaustive-deps

  const byKey = useMemo(() => {
    const m = new Map<string, PartyOption>()
    for (const o of options) { const k = partyKeyOf(o.name); if (k && (!m.has(k) || (o.inMaster && !m.get(k)!.inMaster))) m.set(k, o) }
    return m
  }, [options])
  const all = useMemo(() => [...byKey.values()], [byKey])
  const master = useMemo(() => all.filter(o => o.inMaster).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })), [all])
  const extra = useMemo(() => all.filter(o => !o.inMaster).sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name)), [all])
  const most = useMemo(() => all.filter(o => o.uses > 0).sort((a, b) => b.uses - a.uses).slice(0, 6), [all])

  const typed = q.trim().replace(/\s+/g, ' ')
  const tKey = partyKeyOf(typed)
  const exact = tKey ? byKey.get(tKey) || null : null
  const words = typed.toUpperCase().split(/[^A-Z0-9]+/).filter(w => w.length >= 3)
  // search: the name contains what was typed (letters + digits), or shares its words
  const found = !tKey ? [] : all.map(o => {
    const k = partyKeyOf(o.name), up = o.name.toUpperCase()
    const score = (k.includes(tKey) ? 100 : 0) + words.filter(w => w.length >= 4 && up.includes(w)).length
    return { o, score }
  }).filter(x => x.score > 0 && x.o !== exact).sort((a, b) => b.score - a.score || b.o.uses - a.o.uses).slice(0, 12).map(x => x.o)

  const pick = (name: string) => { onChange(name); setOpen(false); setQ('') }
  const mark = (name: string) => {
    const ws = [tKey && name.toUpperCase().includes(typed.toUpperCase()) ? typed : '', ...words.filter(w => w.length >= 4)].filter(Boolean)
    if (!ws.length) return name
    const re = new RegExp('(' + ws.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig')
    return <>{name.split(re).map((part, i) => i % 2 ? <mark key={i} style={{ background: '#FEF08A', padding: 0 }}>{part}</mark> : part)}</>
  }
  const cur = value ? byKey.get(partyKeyOf(value)) : undefined
  const Row = ({ o, hl }: { o: PartyOption; hl?: boolean }) => (
    <div className="ppick-row" onMouseDown={e => e.preventDefault()} onClick={() => pick(o.name)}
      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', fontSize: 12.5, borderRadius: 6, cursor: 'pointer',
        background: hl || (value && partyKeyOf(value) === partyKeyOf(o.name)) ? '#DBEAFE' : undefined }}>
      <span style={{ fontWeight: 600 }}>{tKey ? mark(o.name) : o.name}</span>
      {!o.inMaster && <span style={{ fontSize: 9.5, fontWeight: 700, color: '#B45309', background: '#FEF3C7', borderRadius: 8, padding: '1px 6px', whiteSpace: 'nowrap' }}>not in Master</span>}
      {o.uses > 0 && <span style={{ marginLeft: 'auto', fontSize: 10.5, color: '#94A3B8', whiteSpace: 'nowrap' }}>{o.uses} {usesLabel}</span>}
    </div>
  )
  const Sec = ({ children }: { children: React.ReactNode }) =>
    <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: '#94A3B8', padding: '7px 8px 3px' }}>{children}</div>

  return (
    <>
      <button ref={btn} type="button" onClick={() => setOpen(v => !v)} title={value || placeholder}
        style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: compact ? '4px 8px' : '7px 10px', fontSize: compact ? 12.5 : 13, borderRadius: 6, cursor: 'pointer', textAlign: 'left',
          background: 'var(--bg-primary, #fff)', border: `1px solid ${open ? '#2563EB' : 'var(--border-medium, #CBD5E1)'}`, boxShadow: open ? '0 0 0 2px #DBEAFE' : 'none',
          color: value ? 'var(--text-primary, #1F2937)' : '#94A3B8', fontWeight: value ? 600 : 400, minHeight: compact ? 28 : 34 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{value || placeholder}</span>
        {value && !cur && !compact && <span style={{ fontSize: 9.5, fontWeight: 700, color: '#B45309', background: '#FEF3C7', borderRadius: 8, padding: '1px 6px' }}>new</span>}
        <span style={{ color: '#94A3B8' }}>▾</span>
      </button>
      {open && pos && createPortal(
        <div ref={box} className="ppick" style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH, zIndex: 10050,
          display: 'flex', flexDirection: 'column', background: 'var(--bg-primary, #fff)', border: '1px solid #CBD5E1', borderRadius: 9,
          boxShadow: '0 10px 28px rgba(15,23,42,.18)', padding: 8, fontFamily: 'inherit' }}>
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={`Type to search ${noun}…`}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (exact) pick(exact.name); else if (found.length === 1 && partyKeyOf(found[0].name).includes(tKey)) pick(found[0].name); else if (typed) pick(typed) } }}
            style={{ width: '100%', padding: '6px 9px', fontSize: 12.5, border: '1px solid #CBD5E1', borderRadius: 6, marginBottom: 4, outline: 'none', flexShrink: 0 }} />
          <div style={{ overflowY: 'auto', minHeight: 0 }}>
            {!tKey ? <>
              {most.length > 0 && <><Sec>Most used</Sec>{most.map(o => <Row key={'m' + o.name} o={o} />)}</>}
              <Sec>{allLabel} · {master.length}</Sec>
              {master.map(o => <Row key={'a' + o.name} o={o} />)}
              {extra.length > 0 && <><Sec>Used on orders · not in Master · {extra.length}</Sec>{extra.map(o => <Row key={'x' + o.name} o={o} />)}</>}
            </> : <>
              {exact && <Row o={exact} hl />}
              {!exact && <Sec>{found.length ? `No ${noun} with this name · similar names` : `No ${noun} with this name`}</Sec>}
              {exact && found.length > 0 && <Sec>Other names</Sec>}
              {found.map(o => <Row key={'f' + o.name} o={o} />)}
              {!exact && (
                <div className="ppick-new" onMouseDown={e => e.preventDefault()} onClick={() => pick(typed)}
                  style={{ marginTop: 6, borderTop: '1px solid #E5E7EB', padding: '9px 8px 4px', fontSize: 12.5, fontWeight: 700, color: '#047857', cursor: 'pointer' }}>
                  ✓ Use “{typed}” — new {noun} <span style={{ fontWeight: 500, color: '#64748B', fontSize: 11 }}>· {newHint}</span>
                </div>
              )}
            </>}
          </div>
        </div>, document.body)}
    </>
  )
}
