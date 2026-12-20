'use client'
// One look for the record pages (FOB, Faulty, Repairing Order): header with
// counts, tabs, search, column filters, process picker, wrap text, columns
// (shown / hidden + widths remembered per user and page), one scroll area.
import React, { useEffect, useState } from 'react'
import { RefreshStamp } from '@/components/useAutoRefresh'
import { loadColPrefs, saveColPrefs, clearColPrefs } from '@/lib/colPrefs'

export interface RGCol {
  key: string; label: string; width: number
  hidden?: boolean                       // hidden until the user ticks it
  num?: boolean
  render?: (r: any) => React.ReactNode   // default: the row's value
  text?: (r: any) => string              // for the column filter (default: the row's value)
  noFilter?: boolean                     // no box in the filter row
}
interface Prefs { hidden?: string[]; widths?: Record<string, number> }

export default function RecordGrid({ code, color, title, subtitle, kpis, tabs, defaultTab, rows, columns, idOf, prefPage,
  searchFields, processOf, processNames, onRefresh, toast, legend, emptyText,
  tab: tabProp, onTab, headerRight, searchPlaceholder, noun, codeRound, pickLabel }: {
  code: string; color: string; title: string; subtitle: string
  kpis: { label: string; value: React.ReactNode; color?: string }[]
  // count: a fixed number instead of counting the rows · dot: a red dot (something to do)
  tabs: { key: string; label: string; match: (r: any) => boolean; count?: number; dot?: boolean }[]
  defaultTab: string
  rows: any[]
  columns: RGCol[]
  idOf: (r: any) => string
  prefPage: string
  searchFields: (r: any) => any[]
  processOf?: (r: any) => string
  processNames?: Record<string, string>
  onRefresh: () => void
  toast?: string
  legend?: string
  emptyText?: string
  tab?: string; onTab?: (key: string) => void   // the page keeps the tab (optional)
  headerRight?: React.ReactNode
  searchPlaceholder?: string
  noun?: string                                 // "order" → "12 orders" (default: record)
  codeRound?: boolean
  pickLabel?: string                            // the picker next to Filter (default: Process)
}) {
  const [tabState, setTabState] = useState(defaultTab)
  const tab = tabProp ?? tabState
  const setTab = (k: string) => { setTabState(k); onTab?.(k) }
  const [search, setSearch] = useState('')
  const [filterRow, setFilterRow] = useState(false)
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [procF, setProcF] = useState('')
  const [wrap, setWrap] = useState(true)
  const [colsMenu, setColsMenu] = useState(false)
  const [prefs, setPrefs] = useState<Prefs>({})
  const [resizing, setResizing] = useState<{ key: string; startX: number; startW: number } | null>(null)
  useEffect(() => { const p = loadColPrefs<Prefs & { wrap?: boolean }>(prefPage); if (p) { setPrefs(p); if (typeof p.wrap === 'boolean') setWrap(p.wrap) } }, [prefPage])
  const save = (p: Prefs, w = wrap) => { setPrefs(p); saveColPrefs(prefPage, { ...p, wrap: w }) }
  const hiddenSet = new Set(prefs.hidden ?? columns.filter(c => c.hidden).map(c => c.key))
  const colW = (c: RGCol) => prefs.widths?.[c.key] || c.width

  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => setPrefs(p => ({ ...p, widths: { ...(p.widths || {}), [resizing.key]: Math.max(50, Math.round(resizing.startW + e.pageX - resizing.startX)) } }))
    const onUp = () => { setResizing(null); setPrefs(p => { saveColPrefs(prefPage, { ...p, wrap }); return p }) }
    document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'
    return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); document.body.style.cursor = ''; document.body.style.userSelect = '' }
  }, [resizing])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!colsMenu) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'mousedown' && (e.target as HTMLElement | null)?.closest?.('.ord-colsmenu, .rg-colsbtn')) return
      setColsMenu(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [colsMenu])

  const textOf = (c: RGCol, r: any) => c.text ? c.text(r) : String(r[c.key] ?? '')
  const q = search.trim().toLowerCase()
  const base = rows.filter(r => {
    if (procF && processOf && processOf(r) !== procF) return false
    if (q && !searchFields(r).some(v => String(v ?? '').toLowerCase().includes(q))) return false
    for (const c of columns) {
      const f = String(filters[c.key] || '').trim().toLowerCase()
      if (f && !textOf(c, r).toLowerCase().includes(f)) return false
    }
    return true
  })
  const cur = tabs.find(t => t.key === tab) || tabs[0]
  const shown = base.filter(cur.match)
  const visible = columns.filter(c => !hiddenSet.has(c.key))
  const tableW = visible.reduce((t, c) => t + colW(c), 0)
  const procs = processOf ? [...new Set(rows.map(processOf).filter(Boolean))] : []
  const activeFilters = Object.values(filters).filter(v => String(v || '').trim()).length
  const last = visible[visible.length - 1]?.key

  return (
    <div className="content" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 42px)', padding: '12px 20px 8px', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 10, flexShrink: 0, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 42, height: 42, padding: '0 8px', borderRadius: codeRound ? '50%' : 10, background: color, color: '#fff', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{code}</div>
        <div>
          <div style={{ fontSize: 19, fontWeight: 800 }}>{title}</div>
          <div className="ord-tiny" style={{ fontSize: 12 }}>{subtitle}</div>
        </div>
        <div style={{ display: 'flex', marginLeft: 10 }}>
          {kpis.map(k => (
            <div key={k.label} style={{ padding: '0 16px', borderLeft: '1px solid var(--border-light)' }}>
              <b style={{ fontSize: 19, display: 'block', color: k.color || undefined }}>{k.value}</b>
              <span style={{ fontSize: 10, color: 'var(--text-tertiary)', letterSpacing: '.05em', textTransform: 'uppercase' }}>{k.label}</span>
            </div>
          ))}
        </div>
        {headerRight && <div style={{ marginLeft: 'auto' }}>{headerRight}</div>}
      </div>
      <div className="ord-top" style={{ flexShrink: 0 }}><div className="ord-tabs">
        {tabs.map(t => <button key={t.key} className={'ord-tab' + (cur.key === t.key ? ' cur' : '')} onClick={() => setTab(t.key)}><b>{t.count ?? base.filter(t.match).length}</b>{t.label}{t.dot && <span className="ord-dot" style={{ marginLeft: 5 }} />}</button>)}
      </div></div>
      {toast && <div style={{ flexShrink: 0, background: 'var(--success-light)', color: 'var(--success)', border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px', marginBottom: 8, fontSize: 13, fontWeight: 600 }}>{toast}</div>}
      <div className="ord-bar" style={{ flexShrink: 0 }}>
        <input className="ord-search" value={search} onChange={e => setSearch(e.target.value)} placeholder={searchPlaceholder || 'Search batch, sub prod no, order, party, colour…'} style={{ width: 310 }} />
        {search && <button className="ord-btn" onClick={() => setSearch('')}>✕</button>}
        <button className={'ord-btn' + (filterRow ? ' on' : '')} onClick={() => setFilterRow(v => !v)}>⏷ Filter{activeFilters ? ' •' : ''}</button>
        {processOf && <select className="ord-sel" value={procF} onChange={e => setProcF(e.target.value)}>
          <option value="">{pickLabel || 'Process'}: All</option>{procs.map(p => <option key={p} value={p}>{processNames?.[p] || p}</option>)}</select>}
        <button className={'ord-btn' + (wrap ? ' on' : '')} onClick={() => { setWrap(!wrap); save(prefs, !wrap) }}>↵ Wrap text</button>
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn rg-colsbtn' + (colsMenu ? ' on' : '')} onClick={() => setColsMenu(v => !v)}>▦ Columns ({visible.length}/{columns.length})</button>
          {colsMenu && <div className="ord-colsmenu" style={{ left: 0, right: 'auto', maxHeight: '60vh', overflow: 'auto' }}>
            <div className="ord-mhead">Show columns — only for you, on this page</div>
            {columns.map(c => (
              <label key={c.key}><input type="checkbox" checked={!hiddenSet.has(c.key)} onChange={() => {
                const h = new Set(hiddenSet); if (h.has(c.key)) h.delete(c.key); else h.add(c.key)
                save({ ...prefs, hidden: [...h] }) }} />{c.label}</label>))}
            <div className="ord-mhead" style={{ cursor: 'pointer', textTransform: 'none' }} onClick={() => { clearColPrefs(prefPage); setPrefs({}) }}>↺ Reset columns</div>
          </div>}
        </div>
        <span className="ord-meta"><b>{shown.length}</b> {noun ? (shown.length === 1 ? noun : noun.endsWith('ch') ? noun + 'es' : noun + 's') : 'record' + (shown.length === 1 ? '' : 's')}</span>
        <span style={{ marginLeft: 'auto' }}><RefreshStamp /></span>
        <button className="ord-btn" onClick={() => onRefresh()} title="Refresh">⟳</button>
      </div>
      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        <table className={'ord-grid mc-grid' + (wrap ? '' : ' mc-nowrap')} style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: tableW, minWidth: '100%' }}>
          <colgroup>{visible.map(c => <col key={c.key} style={{ width: colW(c) }} />)}</colgroup>
          <thead>
            <tr className="h">
              {visible.map(c => (
                <th key={c.key} className={(c.key === last ? 'stkR ' : '') + (c.num ? 'num' : '')} title={c.label}>{c.label}
                  <div className="ord-rz" onMouseDown={e => { e.preventDefault(); e.stopPropagation(); setResizing({ key: c.key, startX: e.pageX, startW: colW(c) }) }} /></th>
              ))}
            </tr>
            {(filterRow || activeFilters > 0) && (
              <tr className="f">{visible.map(c => (
                <th key={'f-' + c.key} className={c.key === last ? 'stkR' : ''}>
                  {!c.noFilter && <input value={filters[c.key] || ''} placeholder="Filter…" onChange={e => setFilters(p => ({ ...p, [c.key]: e.target.value }))} />}</th>))}</tr>
            )}
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr><td colSpan={visible.length} style={{ padding: 48, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 14 }}>{rows.length === 0 ? (emptyText || 'Nothing here yet.') : 'Nothing here — try another tab or filter.'}</td></tr>
            ) : shown.map((r, i) => (
              <tr key={idOf(r)} className={i % 2 ? 'odd' : ''}>
                {visible.map(c => <td key={c.key} className={(c.key === last ? 'stkR ' : '') + (c.num ? 'num' : '')}>{c.render ? c.render(r) : (r[c.key] ?? '-')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ord-legend" style={{ flexShrink: 0 }}>{legend ? legend + ' · ' : ''}columns you show or hide are remembered for you on this page · drag a column edge to resize</div>
    </div>
  )
}

/** Process names from Process Master (code → name) */
export function useProcessNames(): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => {
    fetch('/api/processes', { cache: 'no-store' }).then(r => r.json()).then(j => {
      const n: Record<string, string> = {}
      for (const p of (j?.data || []) as any[]) n[p.code] = p.name || p.code
      setNames(n)
    }).catch(() => {})
  }, [])
  return names
}

export const rgBtn = (kind: 'green' | 'red' | 'amber' | 'blue' | 'purple' | 'grey'): React.CSSProperties => ({
  padding: '4px 10px', fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: 'pointer', whiteSpace: 'nowrap', border: '1px solid',
  ...(kind === 'green' ? { background: '#16A34A', borderColor: '#16A34A', color: '#fff' }
    : kind === 'amber' ? { background: '#D97706', borderColor: '#D97706', color: '#fff' }
    : kind === 'purple' ? { background: '#7C3AED', borderColor: '#7C3AED', color: '#fff' }
    : kind === 'red' ? { background: 'var(--bg-primary)', borderColor: '#DC2626', color: '#DC2626' }
    : kind === 'blue' ? { background: 'var(--bg-primary)', borderColor: '#2563EB', color: '#2563EB' }
    : { background: 'var(--bg-primary)', borderColor: '#CBD5E1', color: '#475569' }),
})
