'use client'
// Machine list for the route box (supervisor page, Repair Queue, phone sheet):
// one line per machine — name · section · capacity — with a search box, the
// section buttons and the suggested machine on top. Replaces the browser's
// own suggestion list, which showed every machine twice.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SECTIONS, sectionOf } from '@/lib/machineSections'

/** "500 kg" — nothing when the machine's name already says it ("Athena 1 (500kg)") */
export function capText(m: any): string {
  const c = String(m?.capacity ?? '').trim()
  if (!c || c === '0') return ''
  return new RegExp('(^|[^0-9.])' + c.replace('.', '\\.') + '\\s*kg', 'i').test(String(m?.name || '')) ? '' : `${c} kg`
}

type Pos = { left: number; width: number; top?: number; bottom?: number; maxH: number }

export default function MachinePicker({ value, onChange, machines, sections, onToggleSection, suggested, placeholder, optional }: {
  value: string                              // machine name ('' = none)
  onChange: (name: string) => void
  machines: any[]                            // active machines
  sections: string[]                         // sections listed (none = all machines)
  onToggleSection: (sec: string) => void
  suggested?: string                         // machine name shown first
  placeholder: string
  optional?: boolean                         // 2nd machine: dashed until picked
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [pos, setPos] = useState<Pos | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)

  const place = () => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const width = Math.min(330, window.innerWidth - 16)
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12
    const up = below < 240 && above > below
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
    setPos(up ? { left, width, bottom: window.innerHeight - r.top + 4, maxH: Math.max(160, Math.min(400, above)) }
              : { left, width, top: r.bottom + 4, maxH: Math.max(160, Math.min(400, below)) })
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
    document.addEventListener('mousedown', out); document.addEventListener('keydown', key)
    window.addEventListener('scroll', out, true); window.addEventListener('resize', out)
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', out, true); window.removeEventListener('resize', out) }
  }, [open])   // eslint-disable-line react-hooks/exhaustive-deps

  const same = (a: any, b: any) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
  const cap = (m: any) => capText(m)
  const cur = machines.find(m => same(m.name, value))
  const s = q.trim().toLowerCase()
  // typing searches every machine; otherwise the picked sections (none = all)
  let list = machines.filter(m => s ? String(m.name || '').toLowerCase().includes(s) : (!sections.length || sections.includes(sectionOf(m))))
  const sug = suggested ? machines.find(m => same(m.name, suggested)) : null
  if (sug && (!s || String(sug.name).toLowerCase().includes(s))) list = [sug, ...list.filter(m => m !== sug)]
  const pick = (name: string) => { onChange(name); setOpen(false); setQ('') }

  return (
    <>
      <button ref={btn} type="button" onClick={() => setOpen(v => !v)} title={value ? value + (cap(cur) ? ' · ' + cap(cur) : '') : placeholder}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 8px', fontSize: 11.5, borderRadius: 5, cursor: 'pointer',
          minWidth: optional && !value ? 0 : 150, maxWidth: 230, textAlign: 'left', background: 'var(--bg-primary, #fff)',
          border: `1px ${optional && !value ? 'dashed' : 'solid'} ${open ? '#2563EB' : '#CBD5E1'}`, boxShadow: open ? '0 0 0 2px #DBEAFE' : 'none',
          color: value ? 'var(--text-primary, #1F2937)' : '#94A3B8', fontWeight: value ? 600 : 400 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
          {value ? <>{value}{cap(cur) && <span style={{ color: '#64748B', fontWeight: 400 }}> · {cap(cur)}</span>}</> : placeholder}
        </span>
        {value
          ? <span role="button" title="Remove this machine" onClick={e => { e.stopPropagation(); onChange('') }} style={{ color: '#94A3B8', fontWeight: 700 }}>✕</span>
          : !optional && <span style={{ color: '#94A3B8' }}>▾</span>}
      </button>
      {open && pos && createPortal(
        <div ref={box} className="mpick" style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH, zIndex: 10050,
          display: 'flex', flexDirection: 'column', background: 'var(--bg-primary, #fff)', border: '1px solid #CBD5E1', borderRadius: 9,
          boxShadow: '0 10px 28px rgba(15,23,42,.18)', padding: 8, fontFamily: 'inherit' }}>
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Type to search machine…"
            onKeyDown={e => { if (e.key === 'Enter' && list[0]) pick(list[0].name) }}
            style={{ width: '100%', padding: '6px 9px', fontSize: 12, border: '1px solid #CBD5E1', borderRadius: 6, marginBottom: 6, outline: 'none', flexShrink: 0 }} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6, alignItems: 'center', flexShrink: 0 }}>
            {SECTIONS.map(sec => {
              const on = sections.includes(sec)
              return <button key={sec} type="button" onClick={() => onToggleSection(sec)}
                style={{ padding: '2px 8px', fontSize: 10, fontWeight: 600, borderRadius: 10, cursor: 'pointer',
                  border: `1px solid ${on ? '#2563EB' : '#D1D5DB'}`, background: on ? '#DBEAFE' : '#fff', color: on ? '#1D4ED8' : '#6B7280' }}>{sec}</button>
            })}
            {!sections.length && <span style={{ fontSize: 10, color: '#9CA3AF' }}>all machines</span>}
          </div>
          <div style={{ overflowY: 'auto', minHeight: 0 }}>
            {list.length === 0 && <div style={{ padding: '10px 8px', fontSize: 12, color: '#9CA3AF' }}>No machine found{s ? '' : ' in these sections'}.</div>}
            {list.map(m => {
              const isSug = m === sug, isCur = same(m.name, value)
              return (
                <div key={m.id} className="mpick-row" onClick={() => pick(m.name)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', fontSize: 12, borderRadius: 6, cursor: 'pointer',
                    background: isCur ? '#DBEAFE' : isSug ? '#F0FDF4' : undefined }}>
                  <span style={{ fontWeight: 600 }}>{m.name}</span>
                  {isSug && <span style={{ fontSize: 9.5, fontWeight: 700, color: '#047857', background: '#D1FAE5', borderRadius: 8, padding: '1px 6px' }}>suggested</span>}
                  <span style={{ fontSize: 10, color: '#94A3B8' }}>{sectionOf(m)}</span>
                  <b style={{ marginLeft: 'auto', fontWeight: 600, color: '#475569', fontSize: 11, whiteSpace: 'nowrap' }}>{cap(m)}</b>
                </div>
              )
            })}
          </div>
        </div>, document.body)}
    </>
  )
}
