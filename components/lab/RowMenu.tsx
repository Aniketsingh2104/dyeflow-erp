'use client'
// ⋯ menu of one row (new Lab look): the less-used actions of a row.
// Opens next to the button (fixed on screen, so the table's scroll box never cuts it off).
import { useEffect, useRef, useState } from 'react'
import Icon from './icons'

export type MenuItem = { label: string; icon?: string; onClick: () => void; danger?: boolean; hidden?: boolean; divider?: boolean }

export default function RowMenu({ items }: { items: MenuItem[] }) {
  const shown = items.filter(i => !i.hidden)
  const [pos, setPos] = useState<{ x: number; y: number; up: boolean } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!pos) return
    const close = () => setPos(null)
    const t = setTimeout(() => { window.addEventListener('click', close); window.addEventListener('scroll', close, true); window.addEventListener('resize', close) }, 0)
    return () => { clearTimeout(t); window.removeEventListener('click', close); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close) }
  }, [pos])
  if (!shown.length) return null
  const open = () => {
    const b = btn.current!.getBoundingClientRect()
    const up = b.bottom + 40 + shown.length * 34 > window.innerHeight
    setPos({ x: Math.max(8, b.right - 214), y: up ? b.top - 6 : b.bottom + 6, up })
  }
  return <>
    <button ref={btn} className={`lab-btn icon${pos ? ' on' : ''}`} title="More" onClick={e => { e.stopPropagation(); pos ? setPos(null) : open() }}><Icon name="more" size={16} /></button>
    {pos && <div className="lab-menu" data-no-autorefresh style={{ left: pos.x, ...(pos.up ? { bottom: window.innerHeight - pos.y } : { top: pos.y }) }} onClick={e => e.stopPropagation()}>
      {shown.map((i, k) => <div key={k}>
        {i.divider && <div className="lab-menu-sep" />}
        <button className={`lab-menu-item${i.danger ? ' danger' : ''}`} onClick={() => { setPos(null); i.onClick() }}>{i.icon && <Icon name={i.icon} size={14} />}{i.label}</button>
      </div>)}
    </div>}
  </>
}
