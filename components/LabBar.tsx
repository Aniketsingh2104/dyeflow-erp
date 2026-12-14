'use client'
// One search / filter / paging / Excel bar for every Lab page.
//   const bar  = useLabBar('fms')                       // state (Unit, Branch and page size are remembered per page)
//   const view = bar.apply(requests, indents)            // view.all = after filters · view.rows = the page on screen
//   <LabBar bar={bar} view={view} doneLabel="Show completed" />
// Search looks in request no, indent no, party, quality, shade, chart no,
// Lab No and the person. The date range is the request date. "Show completed"
// (pages that have it) asks the server for finished requests of that range —
// bar.serverKey changes then, bar.serverParams() are the extra query values.
import { useEffect, useMemo, useRef, useState } from 'react'
import LabHelp from '@/app/lab/_help'

type Row = any
export type LabAccess = {
  unit: (r: Row) => string; branch: (r: Row) => string; date: (r: Row) => string; text: (r: Row) => any[]
}
const SIZES = [25, 50, 100, 0]
const ymdLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function useLabBar(pageKey: string) {
  const key = `dyeflow_lab_bar_${pageKey}`
  const [q, setQ] = useState('')
  const [unit, setUnit] = useState('all')
  const [branch, setBranch] = useState('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [done, setDoneState] = useState(false)
  const [size, setSize] = useState(100)
  const [page, setPage] = useState(1)
  const ready = useRef(false)
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(key) || 'null')
      if (s) { if (s.unit) setUnit(s.unit); if (s.branch) setBranch(s.branch); if (SIZES.includes(s.size)) setSize(s.size) }
    } catch {}
    ready.current = true
  }, [key])
  useEffect(() => { if (ready.current) try { localStorage.setItem(key, JSON.stringify({ unit, branch, size })) } catch {} }, [key, unit, branch, size])
  useEffect(() => { setPage(1) }, [q, unit, branch, from, to, done, size])

  // "Show completed" with no dates → the server sends the finished ones of the last 30 days
  const setDone = setDoneState
  const serverKey = done ? `1|${from}|${to}` : '0'
  const live = useRef({ done, from, to }); live.current = { done, from, to }
  const serverParams = (): Record<string, string> => {
    const c = live.current
    return c.done ? { done: '1', ...(c.from ? { from: c.from } : {}), ...(c.to ? { to: c.to } : {}) } : {}
  }
  const active = !!q || unit !== 'all' || branch !== 'all' || !!from || !!to || done
  const clear = () => { setQ(''); setUnit('all'); setBranch('all'); setFrom(''); setTo(''); setDoneState(false) }

  /** filters + paging; call it in render with the page's rows */
  const apply = (rows: Row[], indents: Row[] = [], custom?: Partial<LabAccess>) => {
    const ind = new Map(indents.map(i => [i.id, i]))
    const acc: LabAccess = {
      unit: r => r.unit || '',
      branch: r => ind.get(r.indent_id)?.branch || '',
      date: r => r.created_at || '',
      text: r => { const i = ind.get(r.indent_id), fd = r.fms_data || {}
        return [r.id, r.indent_id, r.party, r.quality, r.shade_pantone, r.yarn_design, r.unit, fd.chartNumber, fd.approvedLabNumber, ...(fd.labNumbers || []), i?.request_given_by, i?.branch] },
      ...custom,
    }
    const s = q.trim().toLowerCase()
    const f = from ? new Date(from + 'T00:00:00').getTime() : null
    const t = to ? new Date(to + 'T00:00:00').getTime() + 86400000 : null
    // a remembered Unit / Branch that is not in this list any more must not hide everything
    const units = [...new Set(rows.map(acc.unit).filter(Boolean))].sort()
    const branches = [...new Set(rows.map(acc.branch).filter(Boolean))].sort()
    const u = unit !== 'all' && units.includes(unit) ? unit : 'all'
    const b = branch !== 'all' && branches.includes(branch) ? branch : 'all'
    const all = rows.filter(r => {
      if (u !== 'all' && acc.unit(r) !== u) return false
      if (b !== 'all' && acc.branch(r) !== b) return false
      if (f !== null || t !== null) {
        const d = new Date(acc.date(r)).getTime()
        if (!Number.isFinite(d) || (f !== null && d < f) || (t !== null && d >= t)) return false
      }
      return !s || acc.text(r).some(v => String(v ?? '').toLowerCase().includes(s))
    })
    const pages = size === 0 ? 1 : Math.max(1, Math.ceil(all.length / size))
    const pg = Math.min(page, pages)
    const start = size === 0 ? 0 : (pg - 1) * size
    return { all, rows: size === 0 ? all : all.slice(start, start + size), total: rows.length, units, branches, unit: u, branch: b, page: pg, pages, start, indentOf: (r: Row) => ind.get(r.indent_id) }
  }
  return { pageKey, q, setQ, unit, setUnit, branch, setBranch, from, setFrom, to, setTo, done, setDone, size, setSize, page, setPage, serverKey, serverParams, active, clear, apply }
}
export type LabBarState = ReturnType<typeof useLabBar>
export type LabView = ReturnType<LabBarState['apply']>

const dmy = (v: any) => { if (!v) return ''; const d = new Date(v); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB') : String(v) }
const dmyT = (v: any) => { if (!v) return ''; const d = new Date(v); return Number.isFinite(d.getTime()) ? d.toLocaleString('en-GB') : String(v) }
/** the standard Excel columns of a Lab request */
export function requestExportRow(r: Row, indent?: Row) {
  const fd = r.fms_data || {}
  return {
    'Request No': r.id, 'Indent No': r.indent_id || '', 'Request Date': dmyT(r.created_at), 'Unit': r.unit || '', 'Party': r.party || '', 'Quality': r.quality || '',
    'Request Given By': indent?.request_given_by || '', 'Branch': indent?.branch || '', 'Order Status': indent?.order_status || '',
    'Light Source': r.light_source === 'Other' ? (r.light_source_other || 'Other') : (r.light_source || ''),
    'Yarn Design': r.yarn_design || '', 'Shade/Pantone': r.shade_pantone || '', 'Fastness': r.fastness_type || '', 'Fastness Remark': r.fastness_remark || '', 'Other Remark': r.other_remark || '',
    'Recheck': r.is_recheck ? 'Yes' : '', 'Sample Received': dmyT(r.sample_received_at), 'Parameters OK': dmyT(r.parameters_ok_at), 'Moved to FMS': dmyT(r.confirmed ? r.confirmed_at : ''),
    'Chart No': fd.chartNumber || '', 'Delivery Date': dmy(fd.deliveryDate), 'Fabric Required': fd.fabricRequired || '', 'Fabric Received': dmyT(fd.fabricReceivedAt),
    '1st Submission': dmyT(fd.firstSubmissionAt), 'Lab Numbers': (fd.labNumbers || []).join(', '),
    'Parcel': r._dispatch?.id || '', 'Sent': dmyT(r._dispatch?.sent_at), 'Sent by': [r._dispatch?.mode, r._dispatch?.courier, r._dispatch?.docket_no].filter(Boolean).join(' · '),
    'Received': dmyT(r._dispatch?.received_at),
    'To party': r._party?.id || '', 'To party on': dmyT(r._party?.dispatched_at), 'To party by': [r._party?.mode, r._party?.courier, r._party?.docket_no].filter(Boolean).join(' · '),
    'Decision': fd.labDecision || '', 'Approved Lab No': fd.approvedLabNumber || '', 'Decision Date': dmyT(fd.labDecisionAt || fd.labApprovalAt),
  }
}

async function toExcel(rows: Record<string, any>[], name: string) {
  const XLSX = await import('xlsx')
  const ws = XLSX.utils.json_to_sheet(rows)
  const heads = Object.keys(rows[0] || {})
  ws['!cols'] = heads.map(h => ({ wch: Math.min(40, Math.max(h.length + 2, ...rows.slice(0, 200).map(r => String(r[h] ?? '').length + 1))) }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 28))
  const d = new Date()
  XLSX.writeFile(wb, `${name.replace(/\s+/g, '_')}_${ymdLocal(d).replace(/-/g, '')}.xlsx`)
}

// Column show / hide (remembered per page in this browser): hides columns of the
// page's table (.lab-table-wrap) by position. Only for tables with ONE header
// row — Lab FMS (two header rows) keeps all its columns.
function ColumnsMenu({ pageKey }: { pageKey: string }) {
  const k = `dyeflow_lab_cols_${pageKey}`
  const [hidden, setHidden] = useState<string[]>([])
  const [heads, setHeads] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); if (Array.isArray(v)) setHidden(v) } catch {} }, [k])
  const readHeads = () => {
    const rows = document.querySelectorAll('.lab-table-wrap table thead tr')
    if (rows.length !== 1) return []
    return Array.from(rows[0].children).map(th => (th.textContent || '').trim())
  }
  const [list, setList] = useState<string[]>([])
  useEffect(() => {   // keep the column names in step with the table (it appears after loading)
    const t = setInterval(() => { const h = readHeads(); setList(p => p.join('|') === h.join('|') ? p : h) }, 1500)
    setList(readHeads()); return () => clearInterval(t)
  }, [])
  useEffect(() => { setHeads(list) }, [list])
  const save = (v: string[]) => { setHidden(v); try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
  const idx = heads.map((h, i) => (h && hidden.includes(h) ? i + 1 : 0)).filter(Boolean)
  const css = idx.map(n => `.lab-table-wrap table tr > :nth-child(${n})`).join(',')
  if (!heads.length) return null
  return <>
    {css && <style>{`${css}{display:none}`}</style>}
    <span style={{ position: 'relative' }}>
      <button className="small" onClick={() => setOpen(o => !o)} title="Show / hide columns">▦ Columns{hidden.filter(h => heads.includes(h)).length ? ` (${hidden.filter(h => heads.includes(h)).length} hidden)` : ''}</button>
      {open && <div data-no-autorefresh style={{ position: 'absolute', right: 0, top: '110%', zIndex: 50, background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 8,
        boxShadow: '0 8px 24px rgba(0,0,0,0.15)', padding: 8, width: 230, maxHeight: 360, overflow: 'auto' }}>
        {heads.map((h, i) => h ? <label key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, padding: '3px 2px', cursor: 'pointer' }}>
          <input type="checkbox" checked={!hidden.includes(h)} style={{ width: 'auto', margin: 0 }}
            onChange={e => save(e.target.checked ? hidden.filter(x => x !== h) : [...hidden, h])} />{h}</label> : null)}
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <button className="xs" onClick={() => save([])}>Show all</button>
          <button className="xs" style={{ marginLeft: 'auto' }} onClick={() => setOpen(false)}>Done</button>
        </div>
      </div>}
    </span>
  </>
}

export default function LabBar({ bar, view, name, doneLabel, doneHint, exportRows, placeholder, children }: {
  bar: LabBarState; view: LabView
  name: string                                  // Excel file / sheet name, e.g. "Lab FMS"
  doneLabel?: string                            // shows the tick (e.g. "Show completed")
  doneHint?: string                             // shown after the label while ticked with no From date
  exportRows?: (rows: Row[]) => Record<string, any>[]
  placeholder?: string
  children?: React.ReactNode                    // page's own buttons, shown at the right
}) {
  const [busy, setBusy] = useState(false)
  const inp: React.CSSProperties = { padding: '6px 9px', fontSize: 12, border: '1px solid var(--border-medium)', borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-primary)', width: 'auto' }
  const rowsOut = useMemo(() => view.all, [view.all])
  const doExport = async () => {
    if (!rowsOut.length) return
    setBusy(true)
    try { await toExcel(exportRows ? exportRows(rowsOut) : rowsOut.map(r => requestExportRow(r, view.indentOf(r))), name) }
    catch (e: any) { alert('Excel file could not be made: ' + (e?.message || e)) }
    finally { setBusy(false) }
  }
  const end = view.start + view.rows.length
  return (
    <div className="lab-bar" style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <input value={bar.q} onChange={e => bar.setQ(e.target.value)} placeholder={placeholder || 'Search request, indent, party, shade, chart / Lab no, person…'}
        style={{ ...inp, width: 300 }} />
      <select value={view.unit} onChange={e => { bar.setUnit(e.target.value); e.target.blur() }} style={inp} title="Unit">
        <option value="all">All Units</option>
        {view.units.map(u => <option key={u} value={u}>{u}</option>)}
      </select>
      <select value={view.branch} onChange={e => { bar.setBranch(e.target.value); e.target.blur() }} style={inp} title="Branch">
        <option value="all">All Branches</option>
        {view.branches.map(u => <option key={u} value={u}>{u}</option>)}
      </select>
      <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>Date</span>
      <input type="date" value={bar.from} max={bar.to || undefined} onChange={e => bar.setFrom(e.target.value)} style={inp} title="Request date from" />
      <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>to</span>
      <input type="date" value={bar.to} min={bar.from || undefined} onChange={e => bar.setTo(e.target.value)} style={inp} title="Request date to" />
      {doneLabel && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={bar.done} onChange={e => bar.setDone(e.target.checked)} /> {doneLabel}{doneHint && bar.done && !bar.from ? ` (${doneHint})` : ''}
        </label>
      )}
      {bar.active && <button className="xs" onClick={bar.clear} title="Remove every filter">✕ Clear</button>}
      <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {children}
        <span style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
          {view.all.length === 0 ? '0' : `${view.start + 1}–${end}`} of {view.all.length}{view.all.length !== view.total ? ` (filtered from ${view.total})` : ''}
        </span>
        {view.pages > 1 && <>
          <button className="xs" disabled={view.page <= 1} onClick={() => bar.setPage(view.page - 1)}>‹ Prev</button>
          <span style={{ fontSize: 12, fontWeight: 700 }}>{view.page} / {view.pages}</span>
          <button className="xs" disabled={view.page >= view.pages} onClick={() => bar.setPage(view.page + 1)}>Next ›</button>
        </>}
        <select value={bar.size} onChange={e => { bar.setSize(Number(e.target.value)); e.target.blur() }} style={inp} title="Rows per page">
          {SIZES.map(n => <option key={n} value={n}>{n === 0 ? 'All rows' : `${n} rows`}</option>)}
        </select>
        <ColumnsMenu pageKey={bar.pageKey} />
        <LabHelp page={bar.pageKey} />
        <button className="small" disabled={busy || !view.all.length} onClick={doExport} title="Download what is shown (after filters) as an Excel file">⬇ Excel</button>
      </span>
    </div>
  )
}
