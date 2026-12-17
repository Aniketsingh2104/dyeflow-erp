'use client'

// Greige → Greige Open. Batches arrive here from the First Process page
// ("FMS + Greige Open", or later from its tab "Sent · not in Greige Open").
//   TIMESTAMP    = when the batch reached this page
//   PLANNED DATE = that day + the working days of Factory Settings → Greige Open
//   ACTUAL       = when ✓ Done was pressed · DELAY = Actual − Planned (days)
// One button: ✓ Done. Greige Open never holds the batch up on the FMS pages.
import React, { useEffect, useState, useMemo, useCallback } from 'react'
import { useAutoRefresh, RefreshStamp } from '@/components/useAutoRefresh'
import { usePermission } from '@/lib/permissions'
import { useIsMobile } from '@/lib/useIsMobile'
import { getProcessList, getCurrentUser } from '@/lib/db'

const COLS_SHOWN_KEY = 'greigeopen.cols'
const WIDTHS_KEY = 'greigeopen.widths'
const FILTER_ROW_KEY = 'greigeopen.filterRow'

type Col = { key: string; label: string; w: number; optional?: boolean; num?: boolean; noFilter?: boolean }
const COLUMNS: Col[] = [
  { key: 'entered_at',      label: 'TIMESTAMP',     w: 112 },
  { key: 'batch_no',        label: 'BATCH ID',      w: 146 },
  { key: 'sub_prod_no',     label: 'SUB PROD NO.',  w: 98 },
  { key: 'order_number',    label: 'ORDER #',       w: 100 },
  { key: 'party',           label: 'PARTY',         w: 64 },
  { key: 'sub_party',       label: 'SUB PARTY',     w: 210 },
  { key: 'sales_person',    label: 'SALES PERSON',  w: 120, optional: true },
  { key: 'article',         label: 'ARTICLE',       w: 90 },
  { key: 'blend',           label: 'BLEND',         w: 80,  optional: true },
  { key: 'width',           label: 'WIDTH',         w: 70,  optional: true },
  { key: 'gsm',             label: 'GSM',           w: 70,  optional: true },
  { key: 'color',           label: 'COLOR',         w: 92 },
  { key: 'lab_no',          label: 'LAB NO.',       w: 90,  optional: true },
  { key: 'lot_no',          label: 'LOT NO.',       w: 106 },
  { key: 'challan_no',      label: 'CHALLAN NO.',   w: 104 },
  { key: 'kg',              label: 'KG',            w: 60,  num: true },
  { key: 'mtr',             label: 'MTR',           w: 80,  num: true, optional: true },
  { key: 'taka',            label: 'TAKA',          w: 54,  num: true },
  { key: 'remarks',         label: 'REMARKS',       w: 130, optional: true },
  { key: 'first_process',   label: 'FIRST PROCESS', w: 112 },
  { key: 'supervisor',      label: 'SUPERVISOR',    w: 96 },
  { key: 'planned_date',    label: 'PLANNED DATE',  w: 106 },
  { key: 'done_at',         label: 'ACTUAL',        w: 112 },
  { key: 'delay',           label: 'DELAY',         w: 122 },
  { key: 'actions',         label: 'ACTION',        w: 118, noFilter: true },
]
const TABS = [
  { key: 'pending', label: 'Pending' },
  { key: 'late',    label: 'Late', dot: true },
  { key: 'done',    label: 'Done' },
  { key: 'all',     label: 'All' },
]

const istYMD = (v: any) => v ? new Date(v).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : ''
const dmy = (ymd: string) => { const p = String(ymd || '').slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}` : '' }
const stamp = (v: any) => v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }).replace(',', '') : ''
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)

/** Delay of one row: done → Actual − Planned; pending → today − Planned */
function delayOf(r: any): { days: number | null; text: string; kind: 'ok' | 'bad' | 'wait' } {
  if (!r.planned_date) return { days: null, text: '—', kind: 'wait' }
  const end = r.done_at ? istYMD(r.done_at) : istYMD(new Date())
  const d = dayDiff(r.planned_date, end)
  if (r.done_at) return d > 0 ? { days: d, text: `${d} d late`, kind: 'bad' } : { days: 0, text: 'on time', kind: 'ok' }
  if (d > 0) return { days: d, text: `${d} d late`, kind: 'bad' }
  return { days: d, text: d === 0 ? 'due today' : d === -1 ? 'due tomorrow' : `due in ${-d} d`, kind: 'wait' }
}

export default function GreigeOpenPage() {
  const [rows,    setRows]    = useState<any[]>([])
  const [days,    setDays]    = useState(1)
  const [setup,   setSetup]   = useState('')
  const [procs,   setProcs]   = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [busy,    setBusy]    = useState<string | null>(null)
  const [tab,     setTab]     = useState('pending')
  const [search,  setSearch]  = useState('')
  const [supFilter, setSupFilter] = useState('all')
  const [colFilters, setColFilters] = useState<Record<string, string>>({})
  const [colsMenu, setColsMenu] = useState(false)
  const [toast,   setToast]   = useState<{ msg: string; err?: boolean } | null>(null)
  const [shown, setShown] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(COLS_SHOWN_KEY) || '[]')) } catch { return new Set() } })
  const [widths, setWidths] = useState<Record<string, number>>(() => {
    const w = Object.fromEntries(COLUMNS.map(c => [c.key, c.w]))
    try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(WIDTHS_KEY) || '{}'))) if (k in w && typeof v === 'number' && v >= 50) w[k] = v } catch {}
    return w
  })
  const [filterRow, setFilterRow] = useState<boolean>(() => { try { return localStorage.getItem(FILTER_ROW_KEY) === '1' } catch { return false } })
  const [resizing, setResizing] = useState<{ key: string; startX: number; startW: number } | null>(null)
  const perm = usePermission('/greige/open')
  const isMobile = useIsMobile()
  const isAdmin = getCurrentUser()?.role === 'admin'
  const procName = useCallback((c: string) => procs.find((p: any) => p.code === c)?.name || c, [procs])
  const showToast = (msg: string, err = false) => { setToast({ msg, err }); setTimeout(() => setToast(null), 3500) }

  const load = useCallback(async (silent: boolean | unknown = false) => {
    if (silent !== true) setLoading(true)
    try {
      const [d, p] = await Promise.all([
        fetch('/api/greige-open', { cache: 'no-store' }).then(r => r.json()),
        getProcessList().catch(() => ({ data: [] as any[] })),
      ])
      setRows(d.data || []); setDays(d.days ?? 1); setSetup(d.setup || '')
      setProcs((p as any).data || [])
    } catch { /* keep what is on screen */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load(true))

  useEffect(() => {
    if (!resizing) return
    const onMove = (e: MouseEvent) => setWidths(p => ({ ...p, [resizing.key]: Math.max(50, resizing.startW + e.pageX - resizing.startX) }))
    const onUp = () => { setResizing(null); setWidths(p => { try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(p)) } catch {} return p }) }
    document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'
    return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); document.body.style.cursor = ''; document.body.style.userSelect = '' }
  }, [resizing])
  useEffect(() => {
    if (!colsMenu) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'mousedown' && (e.target as HTMLElement | null)?.closest?.('.ord-colsmenu, .go-colsbtn')) return
      setColsMenu(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [colsMenu])

  const textOf = useCallback((r: any, key: string): string => {
    switch (key) {
      case 'entered_at': return stamp(r.entered_at)
      case 'planned_date': return dmy(r.planned_date)
      case 'done_at': return stamp(r.done_at)
      case 'delay': return delayOf(r).text
      case 'first_process': return `${r.first_process} ${procName(r.first_process)}`
    }
    return String(r[key] ?? '')
  }, [procName])
  const inTab = (r: any, t: string) => t === 'all' ? true : t === 'done' ? !!r.done_at : t === 'late' ? (!r.done_at && delayOf(r).kind === 'bad') : !r.done_at

  const base = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(r => {
      if (q && !['batch_no', 'sub_prod_no', 'order_number', 'party', 'sub_party', 'article', 'color', 'lot_no', 'challan_no', 'supervisor'].some(k => String(r[k] ?? '').toLowerCase().includes(q))) return false
      if (supFilter !== 'all' && r.supervisor !== supFilter) return false
      for (const [k, v] of Object.entries(colFilters)) if (v.trim() && !textOf(r, k).toLowerCase().includes(v.toLowerCase())) return false
      return true
    })
  }, [rows, search, supFilter, colFilters, textOf])
  const counts = Object.fromEntries(TABS.map(t => [t.key, base.filter(r => inTab(r, t.key)).length]))
  const filtered = useMemo(() => {
    const list = base.filter(r => inTab(r, tab))
    // pending: most late first · done: last done first
    return tab === 'done' ? list.slice().sort((a, b) => String(b.done_at).localeCompare(String(a.done_at)))
      : list.slice().sort((a, b) => (a.done_at ? 1 : 0) - (b.done_at ? 1 : 0) || String(a.planned_date || '9').localeCompare(String(b.planned_date || '9')))
  }, [base, tab])   // eslint-disable-line react-hooks/exhaustive-deps
  const supervisorsList = useMemo(() => [...new Set(rows.map(r => r.supervisor).filter(Boolean))].sort(), [rows])

  const act = async (r: any, action: 'done' | 'undo') => {
    if (action === 'undo' && !confirm(`Take back Done on ${r.batch_no}?`)) return
    setBusy(r.id)
    try {
      const d = await fetch('/api/greige-open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id: r.id }) })
        .then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
      if (!d.ok) showToast(d.error || 'Not saved', true)
      else showToast(action === 'done' ? `✓ ${r.batch_no} done` : `${r.batch_no} is pending again`)
      await load(true)
    } finally { setBusy(null) }
  }

  const exportExcel = async () => {
    const XLSX = await import('xlsx')
    const data = filtered.map(r => Object.fromEntries(COLUMNS.filter(c => c.key !== 'actions').map(c => {
      const label = c.label.charAt(0) + c.label.slice(1).toLowerCase()
      return [label, c.num ? (parseFloat(r[c.key]) || 0) : c.key === 'delay' ? (delayOf(r).days ?? '') : textOf(r, c.key)]
    })))
    const ws = XLSX.utils.json_to_sheet(data); const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Greige Open')
    XLSX.writeFile(wb, `Greige-Open-${TABS.find(t => t.key === tab)?.label}-${new Date().toISOString().slice(0, 10)}.xlsx`)
  }

  const visible = COLUMNS.filter(c => !c.optional || shown.has(c.key))
  const toggleCol = (key: string) => setShown(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); try { localStorage.setItem(COLS_SHOWN_KEY, JSON.stringify([...n])) } catch {} return n })
  const activeColFilters = Object.values(colFilters).filter(v => v.trim()).length

  const doneBtn = (r: any, big = false) => r.done_at
    ? <>
        <span className="ord-tiny">done{r.done_by ? ` · ${r.done_by}` : ''}</span>
        {isAdmin && <button className="xs" style={{ marginLeft: 4 }} disabled={busy === r.id} onClick={() => act(r, 'undo')} title="Admin: take a wrong Done back">↩</button>}
      </>
    : perm.canEdit
      ? <button className={big ? 'success' : 'xs success'} style={{ fontWeight: 700, ...(big ? { padding: '10px 18px', fontSize: 15 } : {}) }} disabled={busy === r.id} onClick={() => act(r, 'done')}>{busy === r.id ? '…' : '✓ Done'}</button>
      : <span className="ord-tiny">pending</span>

  const cell = (c: Col, r: any): React.ReactNode => {
    const d = delayOf(r)
    switch (c.key) {
      case 'entered_at': return stamp(r.entered_at)
      case 'batch_no': return <b style={{ color: 'var(--accent)' }}>{r.batch_no}</b>
      case 'sub_prod_no': return r.sub_prod_no || <span className="ord-nil">—</span>
      case 'sub_party': return <span style={{ color: 'var(--text-secondary)' }}>{r.sub_party || '—'}</span>
      case 'kg': return <b>{r.kg != null ? parseFloat(r.kg) : '—'}</b>
      case 'first_process': return r.first_process ? <><span className="ra-code fp-code">{r.first_process}</span> {procName(r.first_process)}</> : <span className="ord-nil">—</span>
      case 'planned_date': return r.planned_date ? <b>{dmy(r.planned_date)}</b> : <span className="ord-nil">—</span>
      case 'done_at': return r.done_at ? stamp(r.done_at) : <span className="ord-nil">—</span>
      case 'delay': return <span className={`spl-stg ${d.kind}`}>{d.text}</span>
      case 'actions': return doneBtn(r)
    }
    const v = r[c.key]
    return v === null || v === undefined || v === '' ? <span className="ord-nil">—</span> : String(v)
  }

  if (loading && rows.length === 0) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh', color: 'var(--text-tertiary)', fontSize: 14 }}>Loading…</div>
  )

  const tabsEl = (
    <div className="ord-tabs">
      {TABS.map(t => (
        <button key={t.key} className={'ord-tab' + (tab === t.key ? ' cur' : '')} onClick={() => setTab(t.key)}>
          <b>{counts[t.key] ?? 0}</b>{t.label}{t.dot && (counts[t.key] ?? 0) > 0 && <span className="ord-dot" />}
        </button>
      ))}
    </div>
  )
  const empty = setup || (rows.length === 0 ? 'Nothing in Greige Open yet — batches arrive here from the First Process page.' : `No batches in “${TABS.find(t => t.key === tab)?.label}”.`)

  // ── Phone: cards with one big Done button ──
  if (isMobile) return (
    <div style={{ padding: '10px 10px 60px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{ flex: 1, fontSize: 18, fontWeight: 800 }}>Greige Open</div>
        <button className="small" onClick={() => load()} style={{ minWidth: 40 }}>⟳</button>
      </div>
      <div style={{ overflowX: 'auto', marginBottom: 8 }}>{tabsEl}</div>
      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search batch, order, party, lot…" style={{ width: '100%', marginBottom: 10, borderRadius: 10 }} />
      {toast && <div style={{ borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontSize: 13, fontWeight: 600, background: toast.err ? 'var(--danger-light)' : 'var(--success-light)', color: toast.err ? 'var(--danger)' : 'var(--success)' }}>{toast.msg}</div>}
      {filtered.length === 0 && <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-tertiary)' }}>{empty}</div>}
      {filtered.map(r => { const d = delayOf(r); return (
        <div key={r.id} style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderLeft: `5px solid ${r.done_at ? '#16A34A' : d.kind === 'bad' ? '#DC2626' : '#F59E0B'}`, borderRadius: 12, padding: '10px 12px', marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, color: 'var(--accent)' }}>{r.batch_no}</div>
              <div style={{ fontSize: 13 }}>{[r.sub_party || r.party, r.article, r.color].filter(Boolean).join(' · ')}</div>
              <div className="ord-tiny">{[r.kg != null ? `${parseFloat(r.kg)} kg` : '', r.taka ? `${r.taka} taka` : '', r.lot_no ? `lot ${r.lot_no}` : '', r.supervisor].filter(Boolean).join(' · ')}</div>
              <div style={{ fontSize: 12, marginTop: 4 }}>In {stamp(r.entered_at)} · planned <b>{dmy(r.planned_date)}</b>{r.done_at ? ` · done ${stamp(r.done_at)}` : ''} <span className={`spl-stg ${d.kind}`}>{d.text}</span></div>
            </div>
            <div>{doneBtn(r, true)}</div>
          </div>
        </div>
      ) })}
    </div>
  )

  return (
    <div className="content" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 42px)', padding: '12px 20px 0' }}>
      <div className="ord-top">
        <div style={{ fontSize: 15, fontWeight: 700, marginRight: 6 }}>Greige Open</div>
        {tabsEl}
        <span className="ord-tiny" style={{ marginLeft: 'auto' }}>Planned date = Timestamp + <b>{days}</b> working day{days === 1 ? '' : 's'} (Factory Settings)</span>
      </div>
      <div className="ord-bar">
        <input value={search} onChange={e => setSearch(e.target.value)} className="ord-search" placeholder="Search batch, sub prod no, order, party, lot, challan…" />
        <button className={'ord-btn' + (filterRow || activeColFilters ? ' on' : '')}
          onClick={() => setFilterRow(v => { try { localStorage.setItem(FILTER_ROW_KEY, v ? '0' : '1') } catch {} return !v })}>⏷ Filter{activeColFilters ? ` (${activeColFilters})` : ''}</button>
        {activeColFilters > 0 && <button className="ord-btn" onClick={() => setColFilters({})}>✕</button>}
        <select value={supFilter} onChange={e => setSupFilter(e.target.value)} className="ord-sel">
          <option value="all">Supervisor: All</option>
          {supervisorsList.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <span className="ord-meta"><b>{filtered.length}</b> batch{filtered.length === 1 ? '' : 'es'} · <b>{Math.round(filtered.reduce((t, r) => t + (parseFloat(r.kg) || 0), 0)).toLocaleString('en-IN')}</b> kg</span>
        <div style={{ position: 'relative' }}>
          <button className={'ord-btn go-colsbtn' + (colsMenu ? ' on' : '')} onClick={() => setColsMenu(v => !v)}>▦ Columns</button>
          {colsMenu && (
            <div className="ord-colsmenu">
              <div className="ord-mhead">Extra columns</div>
              {COLUMNS.filter(c => c.optional).map(c => (
                <label key={c.key}><input type="checkbox" checked={shown.has(c.key)} onChange={() => toggleCol(c.key)} />{c.label.charAt(0) + c.label.slice(1).toLowerCase()}</label>
              ))}
            </div>
          )}
        </div>
        <button className="ord-btn" onClick={exportExcel}>⬇ Excel</button>
        <RefreshStamp />
        <button className="ord-btn" onClick={() => load()} title="Refresh">⟳</button>
      </div>
      {toast && (
        <div style={{ flexShrink: 0, borderRadius: 8, padding: '8px 14px', marginBottom: 8, fontSize: 13, fontWeight: 600,
          background: toast.err ? 'var(--danger-light)' : 'var(--success-light)', color: toast.err ? 'var(--danger)' : 'var(--success)',
          border: `1px solid ${toast.err ? 'var(--danger)' : 'var(--success)'}` }}>{toast.msg}</div>
      )}
      <div style={{ flex: 1, minHeight: 0, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
        <table className="ord-grid" style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', width: visible.reduce((s, c) => s + widths[c.key], 0), minWidth: '100%' }}>
          <colgroup>{visible.map(c => <col key={c.key} style={{ width: widths[c.key] }} />)}</colgroup>
          <thead>
            <tr className="h">
              {visible.map(c => (
                <th key={c.key} className={(c.key === 'actions' ? 'stkR ' : '') + (c.num ? 'num' : '')}>
                  {c.label}
                  <div className="ord-rz" onMouseDown={e => { e.preventDefault(); setResizing({ key: c.key, startX: e.pageX, startW: widths[c.key] }) }} />
                </th>
              ))}
            </tr>
            {(filterRow || activeColFilters > 0) && (
              <tr className="f">
                {visible.map(c => (
                  <th key={`f-${c.key}`} className={c.key === 'actions' ? 'stkR' : ''}>
                    {!c.noFilter && <input value={colFilters[c.key] || ''} placeholder="Filter…" onChange={e => setColFilters(p => ({ ...p, [c.key]: e.target.value }))} />}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={visible.length} style={{ padding: 48, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 14 }}>{empty}</td></tr>
            ) : filtered.map((r, i) => {
              const d = delayOf(r)
              return (
                <tr key={r.id} className={[r.done_at ? 'spl-done' : d.kind === 'bad' ? 'ord-hold' : '', i % 2 ? 'odd' : ''].filter(Boolean).join(' ')}>
                  {visible.map(c => <td key={c.key} className={(c.key === 'actions' ? 'stkR ' : '') + (c.num ? 'num' : '')}>{cell(c, r)}</td>)}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="ord-legend">
        Timestamp = when the batch reached this page · Planned date = Timestamp + {days} working day{days === 1 ? '' : 's'} (Sundays and holidays skipped) · Actual = when ✓ Done was pressed · Delay = Actual − Planned · red row = late
      </div>
    </div>
  )
}
