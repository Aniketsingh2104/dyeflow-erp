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
  sort?: (r: any) => number | string | null   // click the header to sort by this
  pin?: boolean                          // stays on the left while scrolling (first columns only)
  cellStyle?: (r: any) => React.CSSProperties | undefined
  title?: string                         // header hover text
}
interface Prefs { hidden?: string[]; widths?: Record<string, number> }

export default function RecordGrid({ code, color, title, subtitle, kpis, tabs, defaultTab, rows, columns, idOf, prefPage,
  searchFields, processOf, processNames, onRefresh, toast, legend, emptyText,
  tab: tabProp, onTab, headerRight, searchPlaceholder, noun, codeRound, pickLabel, pickers, barExtra, defaultSort, select, above }: {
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
  legend?: React.ReactNode
  emptyText?: string
  tab?: string; onTab?: (key: string) => void   // the page keeps the tab (optional)
  headerRight?: React.ReactNode
  searchPlaceholder?: string
  noun?: string                                 // "order" → "12 orders" (default: record)
  codeRound?: boolean
  pickLabel?: string                            // the picker next to Filter (default: Process)
  pickers?: { key: string; label: string; of: (r: any) => string }[]   // more pickers (Supplier, Type …)
  barExtra?: React.ReactNode                    // more buttons in the bar
  above?: React.ReactNode                       // shown between the header and the bar (AI Assistant: question box and lists)
  defaultSort?: { key: string; dir: 1 | -1 }
  // tick boxes in front of the rows (the page keeps the ticked ids); the header box ticks every row shown
  select?: { ids: Set<string>; onChange: (ids: Set<string>) => void; can?: (r: any) => boolean }
}) {
  const [tabState, setTabState] = useState(defaultTab)
  const tab = tabProp ?? tabState
  const setTab = (k: string) => { setTabState(k); onTab?.(k) }
  const [search, setSearch] = useState('')
  // a link can open the page already searched: ?q=13505 (shown on the All tab when the page has one)
  useEffect(() => { try { const q = new URLSearchParams(window.location.search).get('q'); if (q) { setSearch(q); if (tabs.some(t => t.key === 'all')) { setTabState('all'); onTab?.('all') } } } catch {} }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const [filterRow, setFilterRow] = useState(false)
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [procF, setProcF] = useState('')
  const [pickF, setPickF] = useState<Record<string, string>>({})
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(defaultSort || null)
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
    for (const pk of pickers || []) if (pickF[pk.key] && pk.of(r) !== pickF[pk.key]) return false
    if (q && !searchFields(r).some(v => String(v ?? '').toLowerCase().includes(q))) return false
    for (const c of columns) {
      const f = String(filters[c.key] || '').trim().toLowerCase()
      if (f && !textOf(c, r).toLowerCase().includes(f)) return false
    }
    return true
  })
  const cur = tabs.find(t => t.key === tab) || tabs[0]
  const sortCol = sort ? columns.find(c => c.key === sort.key && c.sort) : undefined
  const shown0 = base.filter(cur.match)
  const shown = !sortCol ? shown0 : [...shown0].sort((a, b) => {
    const x = sortCol.sort!(a), y = sortCol.sort!(b)
    if (x == null && y == null) return 0
    if (x == null) return 1
    if (y == null) return -1          // blanks last either way
    return (x < y ? -1 : x > y ? 1 : 0) * sort!.dir
  })
  const SEL: RGCol = { key: '__sel', label: '', width: 36, pin: true, noFilter: true }
  const visible = [...(select ? [SEL] : []), ...columns.filter(c => !hiddenSet.has(c.key))]
  const canSel = (r: any) => !select?.can || select.can(r)
  const shownSel = select ? shown.filter(canSel) : []
  const allSel = !!select && shownSel.length > 0 && shownSel.every(r => select.ids.has(idOf(r)))
  const someSel = !!select && shownSel.some(r => select.ids.has(idOf(r)))
  const tickAll = () => { if (!select) return; const n = new Set(select.ids); for (const r of shownSel) { if (allSel) n.delete(idOf(r)); else n.add(idOf(r)) } select.onChange(n) }
  const tickOne = (r: any) => { if (!select) return; const n = new Set(select.ids); const id = idOf(r); if (n.has(id)) n.delete(id); else n.add(id); select.onChange(n) }
  // pinned columns: left offsets
  const pinLeft: Record<string, number> = {}
  { let left = 0; for (const c of visible) { if (!c.pin) break; pinLeft[c.key] = left; left += prefs.widths?.[c.key] || c.width } }
  const pinStyle = (c: RGCol, head = false): React.CSSProperties | undefined => c.key in pinLeft
    ? { position: 'sticky', left: pinLeft[c.key], zIndex: head ? 4 : 2, background: head ? undefined : 'var(--bg-primary)', boxShadow: 'inset -1px 0 0 var(--border-light)' } : undefined
  const clickSort = (c: RGCol) => { if (!c.sort) return; setSort(s => s && s.key === c.key ? { key: c.key, dir: (s.dir === 1 ? -1 : 1) } : { key: c.key, dir: c.num ? -1 : 1 }) }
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
      {above}
      {tabs.length > 1 && <div className="ord-top" style={{ flexShrink: 0 }}><div className="ord-tabs">
        {tabs.map(t => <button key={t.key} className={'ord-tab' + (cur.key === t.key ? ' cur' : '')} onClick={() => setTab(t.key)}><b>{t.count ?? base.filter(t.match).length}</b>{t.label}{t.dot && <span className="ord-dot" style={{ marginLeft: 5 }} />}</button>)}
      </div></div>}
      {toast && <div style={{ flexShrink: 0, background: 'var(--success-light)', color: 'var(--success)', border: '1px solid var(--success)', borderRadius: 8, padding: '8px 14px', marginBottom: 8, fontSize: 13, fontWeight: 600 }}>{toast}</div>}
      <div className="ord-bar" style={{ flexShrink: 0 }}>
        <input className="ord-search" value={search} onChange={e => setSearch(e.target.value)} placeholder={searchPlaceholder || 'Search batch, sub prod no, order, party, colour…'} style={{ width: 310 }} />
        {search && <button className="ord-btn" onClick={() => setSearch('')}>✕</button>}
        <button className={'ord-btn' + (filterRow ? ' on' : '')} onClick={() => setFilterRow(v => !v)}>⏷ Filter{activeFilters ? ' •' : ''}</button>
        {processOf && <select className="ord-sel" value={procF} onChange={e => setProcF(e.target.value)}>
          <option value="">{pickLabel || 'Process'}: All</option>{procs.map(p => <option key={p} value={p}>{processNames?.[p] || p}</option>)}</select>}
        {(pickers || []).map(pk => {
          const opts = [...new Set(rows.map(pk.of).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
          return <select key={pk.key} className="ord-sel" value={pickF[pk.key] || ''} onChange={e => setPickF(p => ({ ...p, [pk.key]: e.target.value }))}>
            <option value="">{pk.label}: All</option>{opts.map(o => <option key={o} value={o}>{o}</option>)}</select>
        })}
        <button className={'ord-btn' + (wrap ? ' on' : '')} onClick={() => { setWrap(!wrap); save(prefs, !wrap) }}>↵ Wrap text</button>
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn rg-colsbtn' + (colsMenu ? ' on' : '')} onClick={() => setColsMenu(v => !v)}>▦ Columns ({visible.length - (select ? 1 : 0)}/{columns.length})</button>
          {colsMenu && <div className="ord-colsmenu" style={{ left: 0, right: 'auto', maxHeight: '60vh', overflow: 'auto' }}>
            <div className="ord-mhead">Show columns — only for you, on this page</div>
            {columns.map(c => (
              <label key={c.key}><input type="checkbox" checked={!hiddenSet.has(c.key)} onChange={() => {
                const h = new Set(hiddenSet); if (h.has(c.key)) h.delete(c.key); else h.add(c.key)
                save({ ...prefs, hidden: [...h] }) }} />{c.label}</label>))}
            <div className="ord-mhead" style={{ cursor: 'pointer', textTransform: 'none' }} onClick={() => { clearColPrefs(prefPage); setPrefs({}) }}>↺ Reset columns</div>
          </div>}
        </div>
        {barExtra}
        <span className="ord-meta"><b>{shown.length}</b> {noun ? (shown.length === 1 ? noun : noun.endsWith('ch') ? noun + 'es' : noun + 's') : 'record' + (shown.length === 1 ? '' : 's')}</span>
        <span style={{ marginLeft: 'auto' }}><RefreshStamp /></span>
        <button className="ord-btn" onClick={() => onRefresh()} title="Refresh">⟳</button>
      </div>
      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        <table className={'ord-grid mc-grid' + (wrap ? '' : ' mc-nowrap')} style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: tableW, minWidth: '100%' }}>
          <colgroup>{visible.map(c => <col key={c.key} style={{ width: colW(c) }} />)}</colgroup>
          <thead>
            <tr className="h">
              {visible.map(c => c.key === '__sel' ? (
                <th key={c.key} style={{ ...pinStyle(c, true), textAlign: 'center' }} title="Tick every row shown">
                  <input type="checkbox" checked={allSel} ref={el => { if (el) el.indeterminate = someSel && !allSel }} onChange={tickAll} disabled={!shownSel.length} style={{ width: 'auto' }} /></th>
              ) : (
                <th key={c.key} className={(c.key === last ? 'stkR ' : '') + (c.num ? 'num' : '')} title={c.title || c.label}
                  style={{ ...pinStyle(c, true), cursor: c.sort ? 'pointer' : undefined }} onClick={() => clickSort(c)}>{c.label}{sort?.key === c.key && c.sort ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                  <div className="ord-rz" onClick={e => e.stopPropagation()} onMouseDown={e => { e.preventDefault(); e.stopPropagation(); setResizing({ key: c.key, startX: e.pageX, startW: colW(c) }) }} /></th>
              ))}
            </tr>
            {(filterRow || activeFilters > 0) && (
              <tr className="f">{visible.map(c => (
                <th key={'f-' + c.key} className={c.key === last ? 'stkR' : ''} style={pinStyle(c, true)}>
                  {!c.noFilter && <input value={filters[c.key] || ''} placeholder="Filter…" onChange={e => setFilters(p => ({ ...p, [c.key]: e.target.value }))} />}</th>))}</tr>
            )}
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr><td colSpan={visible.length} style={{ padding: 48, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 14 }}>{rows.length === 0 ? (emptyText || 'Nothing here yet.') : 'Nothing here — try another tab or filter.'}</td></tr>
            ) : shown.map((r, i) => {
              const on = !!select && select.ids.has(idOf(r))
              return (
              <tr key={idOf(r)} className={i % 2 ? 'odd' : ''}>
                {visible.map(c => c.key === '__sel'
                  ? <td key={c.key} style={{ ...pinStyle(c), textAlign: 'center', ...(on ? { background: '#EFF6FF' } : {}) }}>
                      {canSel(r) && <input type="checkbox" checked={on} onChange={() => tickOne(r)} style={{ width: 'auto' }} />}</td>
                  : <td key={c.key} className={(c.key === last ? 'stkR ' : '') + (c.num ? 'num' : '')} style={{ ...pinStyle(c), ...(c.cellStyle?.(r) || {}), ...(on ? { background: '#EFF6FF' } : {}) }}>{c.render ? c.render(r) : (r[c.key] ?? '-')}</td>)}
              </tr>
            ) })}
          </tbody>
        </table>
      </div>
      <div className="ord-legend" style={{ flexShrink: 0 }}>{legend ? <>{legend} · </> : ''}columns you show or hide are remembered for you on this page · drag a column edge to resize</div>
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
