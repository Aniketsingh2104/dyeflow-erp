'use client'
// Inventory → Colour Store IMS. One row per item of Colour Chemical Master,
// stock from the daily store report upload (grams, shown in kg).
//   MAX = Lead × Safety × Avg/day (typed in Colour Chemical Master)
//   status: Below 33% · 33–66% · Healthy 66–100% · Excess (above MAX) · Zero ·
//           Non-moving (no fall for N days) · Not in report (no row on the latest upload)
//   actual avg / run-out date / order today / month in-out: lib/imsCalc.ts (from the uploads only)
//   Future Req: recipe qty × open dyeing kg (lib/futureRequirement.ts)
//   Order kg = MAX + Future Req − stock
//   Bought in excess: previous upload above MAX and this upload higher → the increase is a
//     purchase made while in excess (lib/imsCalc.ts excessBuys); explained on the row
//     (colour_store_excess_notes, dyeflow-section52-ims-excess.sql)
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import RecordGrid, { RGCol, rgBtn } from '@/components/RecordGrid'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import { usePageEdit } from '@/components/PageGuard'
import { usePermission } from '@/lib/permissions'
import { toCsv } from '@/lib/csv'
import { imsCalc, avgOff, monthInOut, fillGaps, excessBuys, ymdAdd, imsSettingsFrom, DEFAULT_IMS, ImsSettings, ImsStatus, Pt } from '@/lib/imsCalc'

const p2 = (n: number) => String(n).padStart(2, '0')
const todayYMD = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` }
const dm = (ymd?: string | null) => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : ''
const dmy = (ymd?: string | null) => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}` : '-'
const nf = (v: number | null | undefined, d = 1) => v == null ? '' : v.toLocaleString('en-IN', { maximumFractionDigits: d })
const inr = (v: number) => v >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)} L` : `₹${Math.round(v).toLocaleString('en-IN')}`
const rupees = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`
const num = (v: any) => { if (v == null || v === '') return null; const n = parseFloat(v); return isFinite(n) ? n : null }
const keyOf = (v: any) => String(v ?? '').trim().toLowerCase()

const STATUS: Record<ImsStatus, { label: string; bg: string; fg: string }> = {
  crit: { label: 'Below 33%', bg: '#FEE2E2', fg: '#B91C1C' }, warn: { label: '33–66%', bg: '#FEF3C7', fg: '#B45309' },
  ok: { label: 'Healthy', bg: '#DCFCE7', fg: '#15803D' }, excess: { label: 'Excess', bg: '#DBEAFE', fg: '#1D4ED8' },
  zero: { label: 'Zero', bg: '#E5E7EB', fg: '#374151' }, nonmoving: { label: 'Non-moving', bg: '#EDE9FE', fg: '#6D28D9' },
  notinreport: { label: 'Not in any report', bg: '#F1F5F9', fg: '#64748B' }, none: { label: 'No plan data', bg: '#F1F5F9', fg: '#64748B' },
}
// a stock figure's tint against MAX (date columns)
const tintOf = (kg: number, max: number | null): React.CSSProperties | undefined => {
  if (kg <= 0) return { background: '#E5E7EB' }
  if (!max) return undefined
  const p = kg / max
  return { background: p > 1 ? '#DBEAFE' : p >= 0.66 ? '#DCFCE7' : p >= 0.33 ? '#FEF3C7' : '#FEE2E2' }
}

export default function ColourStoreIMSPage() {
  const { canEdit } = usePageEdit()
  const pMaster = usePermission('/setup/colour-chemical-master')
  const canPlan = canEdit || pMaster.canEdit      // update_planning: Edit on Inventory or Colour Chemical Master (lib/access.ts)
  const [chemicals, setChemicals] = useState<any[]>([])
  const [stock, setStock] = useState<any[]>([])
  const [future, setFuture] = useState<any>(null)
  const [st, setSt] = useState<ImsSettings>(DEFAULT_IMS)
  const [loaded, setLoaded] = useState(false)
  const [tab, setTab] = useState('all')
  const first = useRef(true)
  const [dateWin, setDateWin] = useState(4)
  const [toast, setToast] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [orderOpen, setOrderOpen] = useState(false)
  const [monthOpen, setMonthOpen] = useState(false)
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3500) }
  const [notes, setNotes] = useState<any[]>([])          // explained purchases (excess_note)
  const [buyDays, setBuyDays] = useState(30)              // Bought in excess: period (0 = all)
  const [buyShow, setBuyShow] = useState<'open' | 'explained' | 'all'>('open')
  const [explain, setExplain] = useState<any>(null)

  const load = useCallback(async () => {
    const res = await fetch('/api/colour-store', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (res?.ok) { setChemicals(res.chemicals || []); setStock(res.stock || []); setFuture(res.future || null); setSt(imsSettingsFrom(res.settings)); setNotes(res.excessNotes || []); setLoaded(true) }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())

  // uploads per item (kg) and the upload days
  const { ptsByName, allDates, rateByName, groupByName } = useMemo(() => {
    const m: Record<string, Pt[]> = {}, rate: Record<string, number> = {}, grp: Record<string, string> = {}
    const days = new Set<string>()
    const latestOf: Record<string, string> = {}
    for (const s of stock) {
      const k = keyOf(s.name)
      ;(m[k] ||= []).push({ date: s.stock_date, kg: (parseFloat(s.stock_qty) || 0) / 1000 })
      days.add(s.stock_date)
      if (!latestOf[k] || s.stock_date > latestOf[k]) {
        latestOf[k] = s.stock_date
        if (s.rate != null && s.rate !== '') rate[k] = parseFloat(s.rate) * 1000      // upload rate is per gram
        if (s.group_name) grp[k] = s.group_name
      }
    }
    return { ptsByName: m, allDates: [...days].sort(), rateByName: rate, groupByName: grp }
  }, [stock])
  const latest = allDates.length ? allDates[allDates.length - 1] : null

  const rows = useMemo(() => chemicals.map((c: any) => {
    const k = keyOf(c.name)
    const { pts, filled } = fillGaps(ptsByName[k] || [], allDates)      // missing from a day's report = 0 kg that day
    const lead = num(c.lead_time), safety = num(c.safety_factor), avg = num(c.avg_daily_consumption)
    const maxKg = lead != null && safety != null && avg != null ? lead * safety * avg : null
    const calc = imsCalc(pts, latest, avg, maxKg, lead, st)
    const fut = future?.byName?.[k] || null
    const futureKg: number | null = fut ? fut.kg : null
    const stockKg = calc.stockKg
    const reorder = maxKg != null ? Math.max(0, maxKg + (futureKg || 0) - (stockKg || 0))
      : futureKg != null && futureKg > (stockKg || 0) ? futureKg - (stockKg || 0) : null
    const rate = num(c.rate) ?? rateByName[k] ?? null
    const byDate: Record<string, number> = {}
    for (const p of pts) byDate[p.date] = p.kg
    return {
      ...c, k, lead, safety, avg, maxKg, ...calc, futureKg, futureOrders: fut?.orders || [],
      short: futureKg != null && stockKg != null && futureKg > stockKg ? futureKg - stockKg : null,
      reorder, rate, value: stockKg != null && stockKg > 0 && rate ? stockKg * rate : null,
      group: (c.type && String(c.type).trim()) || groupByName[k] || '',
      supplier: String(c.supplier || '').trim(), ctype: String(c.consumable_type || '').trim(),
      byDate, pts, filled, leftReport: calc.stockKg === 0 && filled.has(latest || '') ? pts.filter(x => !filled.has(x.date)).pop()?.date || null : null,
    }
  }), [chemicals, ptsByName, allDates, latest, st, future, rateByName, groupByName])

  useEffect(() => {
    if (!loaded || !first.current) return
    first.current = false
    if (rows.some(r => r.orderToday)) setTab('order')
  }, [loaded, rows])

  const sum = (f: (r: any) => number | null) => rows.reduce((t, r) => t + (f(r) || 0), 0)
  const stockValue = sum(r => r.value)
  const excessValue = sum(r => r.status === 'excess' && r.rate && r.maxKg ? (r.stockKg - r.maxKg) * r.rate : null)
  const nmValue = sum(r => r.status === 'nonmoving' ? r.value : null)
  const nOrder = rows.filter(r => r.orderToday).length

  // ── Bought in excess: one row per purchase, newest day first ──
  const allBuys = useMemo(() => {
    const noteOf: Record<string, any> = {}
    for (const n of notes) noteOf[`${n.chemical_id}|${String(n.stock_date).slice(0, 10)}`] = n
    const out: any[] = []
    for (const r of rows) for (const b of excessBuys(r.pts, r.maxKg)) out.push({
      kind: 'buy', id: `buy|${r.id}|${b.date}`, chemId: r.id, name: r.name, group: r.group, ctype: r.ctype, supplier: r.supplier,
      ...b, maxKg: r.maxKg, rate: r.rate, buyValue: r.rate ? b.inc * r.rate : null,
      stockNow: r.stockKg, nowStatus: r.status, nowPct: r.pct, futureKg: r.futureKg, note: noteOf[`${r.id}|${b.date}`] || null,
    })
    return out.sort((a, b) => b.date.localeCompare(a.date) || (b.buyValue || 0) - (a.buyValue || 0))
  }, [rows, notes])
  const buyFrom = latest && buyDays > 0 ? ymdAdd(latest, -buyDays) : ''
  const inPeriod = allBuys.filter(b => b.date > buyFrom)
  const timesOf: Record<string, number> = {}
  for (const b of inPeriod) timesOf[b.chemId] = (timesOf[b.chemId] || 0) + 1
  const buys = inPeriod.filter(b => buyShow === 'all' || (buyShow === 'explained') === !!b.note).map(b => ({ ...b, times: timesOf[b.chemId] }))
  const buyValue = inPeriod.reduce((t, b) => t + (b.note?.reason === 'return' ? 0 : b.buyValue || 0), 0)
  const newToday = !!latest && inPeriod.some(b => b.date === latest && !b.note)
  const isBuy = tab === 'buy'
  const today = todayYMD()
  const sunday = new Date().getDay() === 0
  const missing = !!latest && latest < today && !sunday

  const applyActual = async (r: any) => {
    if (!confirm(`${r.name}: set Avg/day to the actual ${nf(r.actualAvg, 2)} kg (typed now: ${nf(r.avg, 2)})?\nMAX becomes ${nf((r.lead || 0) * (r.safety || 0) * r.actualAvg, 0)} kg.`)) return
    const res = await fetch('/api/colour-chemicals', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_planning', id: r.id, avgDailyConsumption: Math.round(r.actualAvg * 100) / 100 }) })
      .then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return }
    say(`✓ ${r.name}: Avg/day ${nf(r.actualAvg, 2)} kg`); load()
  }

  const shownDates = dateWin > 0 ? allDates.slice(-dateWin) : allDates
  const nil = <span className="ord-nil">—</span>
  // planning values are entered on Setup → Colour Chemical Master; blank ones link there
  const plan = (r: any, v: number | null, d = 2) => v != null ? nf(v, d)
    : <a href={`/setup/colour-chemical-master?q=${encodeURIComponent(r.name)}`} title="Not set — click to enter it in Colour Chemical Master" style={{ color: '#B45309', fontWeight: 700, textDecoration: 'none' }}>—</a>
  const cols: RGCol[] = [
    { key: 'name', label: 'Item', width: 220, pin: true, sort: r => String(r.name).toLowerCase(), text: r => `${r.name} ${r.group} ${r.ctype}`,
      render: r => <div><b>{r.name}</b><div className="ord-tiny">{[r.group, r.ctype].filter(Boolean).join(' · ')}</div></div> },
    { key: 'supplier', label: 'Supplier', width: 150, sort: r => r.supplier.toLowerCase() || null, render: r => r.supplier || <span className="ord-nil">— not set</span> },
    { key: 'rate', label: 'Rate/kg', width: 80, num: true, sort: r => r.rate, render: r => r.rate != null ? nf(r.rate, 2) : nil },
    { key: 'avg', label: 'Avg/day kg', width: 120, num: true, sort: r => r.avg, title: 'Typed in Colour Chemical Master · actual = average daily fall over the uploads',
      text: r => `${r.avg ?? ''} ${r.actualAvg ?? ''}`,
      render: r => {
        const off = avgOff(r.avg, r.actualAvg)
        return <div><b>{plan(r, r.avg)}</b>
          {r.actualAvg != null
            ? <div className="ord-tiny" style={off ? { color: '#B91C1C', fontWeight: 600 } : undefined} title={`over ${r.actualDays} upload days`}>
                actual {nf(r.actualAvg, 2)}{off ? ' ⚠' : ''}
                {off && canPlan && <> · <a style={{ cursor: 'pointer', textDecoration: 'underline' }} onClick={() => applyActual(r)}>use</a></>}</div>
            : <div className="ord-tiny" title={`needs ${st.minUploads} upload days`}>actual — ({r.actualDays}/{st.minUploads} days)</div>}</div>
      } },
    { key: 'lead', label: 'Lead d', width: 60, num: true, sort: r => r.lead, render: r => plan(r, r.lead, 1) },
    { key: 'safety', label: 'Safety', width: 62, num: true, sort: r => r.safety, render: r => plan(r, r.safety, 2) },
    { key: 'max', label: 'MAX kg', width: 76, num: true, sort: r => r.maxKg, render: r => r.maxKg != null ? <b>{nf(r.maxKg, 0)}</b> : nil },
    { key: 'stock', label: 'Stock', width: 120, num: true, sort: r => r.stockKg, text: r => `${r.stockKg ?? ''} ${STATUS[r.status as ImsStatus].label}`,
      render: r => { const s = STATUS[r.status as ImsStatus]
        return r.stockKg == null ? <span className="ord-tiny" title="never in any stock report upload">not in any report</span>
          : <div><span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 10, fontWeight: 700, fontSize: 11.5, background: s.bg, color: s.fg }}>{nf(r.stockKg, 1)} kg</span>
            <div className="ord-tiny">{r.leftReport ? `left report after ${dm(r.leftReport)}` : <>{s.label}{r.pct != null && r.status !== 'zero' ? ` · ${Math.round(r.pct * 100)}%` : ''}</>}</div></div> } },
    { key: 'runs', label: 'Runs out', width: 130, sort: r => r.daysLeft, title: 'stock ÷ actual avg (typed avg until there are enough uploads) — Sundays skipped',
      text: r => `${dm(r.runsOut)} ${r.orderToday ? 'order today' : ''}`,
      render: r => r.status === 'zero' ? <div><b style={{ color: '#B91C1C' }}>empty</b><div className="ord-tiny">{r.orderToday ? <b style={{ color: '#B91C1C' }}>order today</b> : r.lastFall ? `last used ${dm(r.lastFall)}` : 'not used in the uploads'}</div></div>
        : r.status === 'nonmoving' ? <div><span className="ord-nil">not used</span><div className="ord-tiny">{r.lastFall ? `since ${dm(r.lastFall)}` : `in ${st.nonMovingDays}+ days`}</div></div>
        : r.runsOut ? <div><b style={{ color: r.orderToday ? '#B91C1C' : undefined }}>{dm(r.runsOut)}</b>
            <div className="ord-tiny">{nf(r.daysLeft, 1)} days{r.orderToday ? <> · <b style={{ color: '#B91C1C' }}>order today</b></> : ''}</div></div> : nil },
    { key: 'future', label: 'Future req kg', width: 96, num: true, sort: r => r.futureKg, title: 'Recipe qty (per 1 kg of fabric) × remaining dyeing kg of open orders with that Lab No.',
      cellStyle: r => r.short != null ? { background: '#FEF3C7' } : undefined,
      render: r => r.futureKg == null ? nil : <div title={r.futureOrders.map((o: any) => `${o.order_number} · ${o.lab_no} · ${o.kg} kg`).join('\n')}>
        <b>{nf(r.futureKg, r.futureKg < 1 ? 3 : r.futureKg < 10 ? 2 : 0)}</b>{r.short != null && <div className="ord-tiny" style={{ color: '#92400E' }}>short {nf(r.short, r.short < 10 ? 2 : 0)}</div>}</div> },
    { key: 'order', label: 'Order kg', width: 80, num: true, sort: r => r.reorder, title: 'MAX + Future Req − stock',
      render: r => r.reorder != null && r.reorder > 0 ? <b style={{ color: r.status === 'crit' || r.orderToday ? '#B91C1C' : undefined }}>{nf(r.reorder, 0)}</b> : <span className="ord-nil">0</span> },
    { key: 'value', label: 'Value', width: 96, num: true, sort: r => r.value, render: r => r.value != null ? rupees(r.value) : nil },
    { key: 'lastFall', label: 'Last used', width: 84, hidden: true, sort: r => r.lastFall, render: r => r.lastFall ? dmy(r.lastFall) : nil },
    { key: 'ctype', label: 'Consumable type', width: 130, hidden: true, sort: r => r.ctype.toLowerCase() || null, render: r => r.ctype || nil },
    ...shownDates.map((d): RGCol => ({
      key: 'd:' + d, label: dm(d), width: 70, num: true, sort: r => r.byDate[d] ?? null, title: dmy(d), text: r => String(r.byDate[d] ?? ''),
      cellStyle: r => r.byDate[d] != null ? tintOf(r.byDate[d], r.maxKg) : undefined,
      render: r => r.byDate[d] == null ? <span className="ord-nil" title="before the item's first upload">·</span>
        : r.filled.has(d) ? <span title="not in that day's report — taken as 0 (the report leaves out empty items)">0</span> : nf(r.byDate[d], 1),
    })),
  ]

  const tabs = [
    { key: 'order', label: 'Order today', match: (r: any) => r.orderToday, dot: nOrder > 0 },
    { key: 'crit', label: 'Below 33%', match: (r: any) => r.status === 'crit' },
    { key: 'warn', label: '33–66%', match: (r: any) => r.status === 'warn' },
    { key: 'ok', label: 'Healthy', match: (r: any) => r.status === 'ok' },
    { key: 'excess', label: 'Excess', match: (r: any) => r.status === 'excess' },
    { key: 'zero', label: 'Zero', match: (r: any) => r.status === 'zero' },
    { key: 'nonmoving', label: `Non-moving ${st.nonMovingDays} d`, match: (r: any) => r.status === 'nonmoving' },
    { key: 'notinreport', label: 'Not in any report', match: (r: any) => r.status === 'notinreport' },
    { key: 'none', label: 'No plan data', match: (r: any) => r.status === 'none' },
    { key: 'buy', label: 'Bought in excess', match: (r: any) => r.kind === 'buy', dot: newToday },
    { key: 'all', label: 'All', match: (r: any) => r.kind !== 'buy' },
  ]
  const REASON: Record<string, string> = { return: 'Return / correction — not a purchase', order: 'Needed for an order', deal: 'Bulk / price deal', other: 'Other' }
  const buyCols: RGCol[] = [
    { key: 'b_day', label: 'Day', width: 82, pin: true, sort: r => r.date, text: r => dmy(r.date),
      render: r => <div><b>{dm(r.date)}</b><div className="ord-tiny">vs {dm(r.prevDate)}</div></div> },
    { key: 'b_item', label: 'Item', width: 220, pin: true, sort: r => String(r.name).toLowerCase(), text: r => `${r.name} ${r.group} ${r.ctype}`,
      render: r => <div><b>{r.name}</b><div className="ord-tiny">{[r.group, r.ctype].filter(Boolean).join(' · ')}</div></div> },
    { key: 'b_sup', label: 'Supplier', width: 140, sort: r => r.supplier.toLowerCase() || null, render: r => r.supplier || <span className="ord-nil">— not set</span> },
    { key: 'b_max', label: 'MAX kg', width: 76, num: true, sort: r => r.maxKg, render: r => <b>{nf(r.maxKg, 0)}</b> },
    { key: 'b_prev', label: 'Stock before', width: 96, num: true, sort: r => r.prev, title: 'stock on the previous upload — already above MAX',
      render: r => <div><span style={{ color: '#1D4ED8', fontWeight: 700 }}>{nf(r.prev, 1)}</span><div className="ord-tiny">{dm(r.prevDate)} · {Math.round(r.prev / r.maxKg * 100)}%</div></div> },
    { key: 'b_inc', label: 'Bought kg', width: 88, num: true, sort: r => r.inc, title: 'the increase over the previous upload',
      render: r => <b style={{ color: '#B91C1C' }}>+{nf(r.inc, r.inc < 10 ? 2 : 1)}</b> },
    { key: 'b_after', label: 'Stock after', width: 92, num: true, sort: r => r.kg, render: r => <div>{nf(r.kg, 1)}<div className="ord-tiny">{Math.round(r.kg / r.maxKg * 100)}% of MAX</div></div> },
    { key: 'b_val', label: 'Value', width: 96, num: true, sort: r => r.buyValue, title: 'Bought kg × rate',
      render: r => r.buyValue != null ? <b>{rupees(r.buyValue)}</b> : <span className="ord-nil">no rate</span> },
    { key: 'b_times', label: 'Times', width: 64, num: true, sort: r => r.times, title: `purchases in excess of this item in the period`,
      render: r => r.times > 1 ? <b style={{ color: '#B91C1C' }}>{r.times}×</b> : <span className="ord-tiny">1×</span> },
    { key: 'b_now', label: 'Stock now', width: 104, num: true, sort: r => r.stockNow, text: r => String(r.stockNow ?? ''),
      render: r => { const s = STATUS[r.nowStatus as ImsStatus]
        return r.stockNow == null ? nil : <div><span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 10, fontWeight: 700, fontSize: 11.5, background: s.bg, color: s.fg }}>{nf(r.stockNow, 1)} kg</span>
          <div className="ord-tiny">{s.label}{r.nowPct != null && r.nowStatus !== 'zero' ? ` · ${Math.round(r.nowPct * 100)}%` : ''}</div></div> } },
    { key: 'b_future', label: 'Future req kg', width: 92, num: true, sort: r => r.futureKg, title: 'today’s Future Req (open orders) — not stored for the purchase day',
      render: r => r.futureKg != null ? nf(r.futureKg, r.futureKg < 10 ? 2 : 0) : nil },
    { key: 'b_note', label: 'Explained', width: 230, sort: r => r.note ? r.note.reason : null, text: r => r.note ? `${REASON[r.note.reason]} ${r.note.remark || ''}` : 'not explained',
      render: r => <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
        <div style={{ flex: 1, minWidth: 0 }}>{r.note
          ? <><span style={{ display: 'inline-block', padding: '1px 7px', borderRadius: 8, fontSize: 11, fontWeight: 700, background: r.note.reason === 'return' ? '#F1F5F9' : '#DCFCE7', color: r.note.reason === 'return' ? '#475569' : '#15803D' }}>{REASON[r.note.reason]}</span>
              {r.note.remark && <div style={{ fontSize: 11.5, marginTop: 2 }}>{r.note.remark}</div>}
              <div className="ord-tiny">{r.note.noted_by || ''}{r.note.noted_at ? ` · ${dm(String(r.note.noted_at).slice(0, 10))}` : ''}</div></>
          : <span className="ord-tiny" style={{ color: '#B45309', fontWeight: 600 }}>not explained</span>}</div>
        {canEdit && <button style={rgBtn(r.note ? 'grey' : 'amber')} onClick={() => setExplain(r)}>{r.note ? 'Edit' : 'Explain'}</button>}
      </div> },
  ]
  const exportBuys = () => {
    const head = ['Upload day', 'Previous upload', 'Item', 'Group', 'Consumable type', 'Supplier', 'MAX kg', 'Stock before kg', 'Bought kg', 'Stock after kg', 'Rate/kg', 'Value ₹', 'Times in period', 'Explained', 'Remark', 'By']
    const body = buys.map(b => [dmy(b.date), dmy(b.prevDate), b.name, b.group, b.ctype, b.supplier, Math.round(b.maxKg * 100) / 100, b.prev, b.inc, b.kg, b.rate, b.buyValue != null ? Math.round(b.buyValue) : null,
      b.times, b.note ? REASON[b.note.reason] : '', b.note?.remark || '', b.note?.noted_by || ''])
    const ws = XLSX.utils.aoa_to_sheet([head, ...body]); ws['!cols'] = head.map((h, i) => ({ wch: i === 2 ? 40 : 13 }))
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Bought in excess')
    XLSX.writeFile(wb, `Colour_Store_bought_in_excess_${latest || today}.xlsx`)
  }

  const exportExcel = () => {
    const head = ['Item', 'Group', 'Consumable type', 'Supplier', 'Rate/kg', 'Avg/day kg (typed)', 'Actual avg/day kg', 'Lead days', 'Safety', 'MAX kg',
      'Stock kg', 'Status', 'Runs out', 'Days left', 'Order today', 'Future req kg', 'Order kg', 'Value ₹', 'Last used', ...shownDates.map(dmy)]
    const body = rows.map(r => [r.name, r.group, r.ctype, r.supplier, r.rate, r.avg, r.actualAvg, r.lead, r.safety, r.maxKg != null ? Math.round(r.maxKg * 100) / 100 : null,
      r.stockKg, STATUS[r.status as ImsStatus].label, r.runsOut ? dmy(r.runsOut) : '', r.daysLeft, r.orderToday ? 'yes' : '', r.futureKg, r.reorder != null ? Math.round(r.reorder * 100) / 100 : null,
      r.value != null ? Math.round(r.value) : null, r.lastFall ? dmy(r.lastFall) : '', ...shownDates.map(d => r.byDate[d] ?? null)])
    const ws = XLSX.utils.aoa_to_sheet([head, ...body]); ws['!cols'] = head.map((h, i) => ({ wch: i === 0 ? 40 : 12 }))
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Colour Store IMS')
    XLSX.writeFile(wb, `Colour_Store_IMS_${latest || today}.xlsx`)
  }

  const exportCsv = () => {
    const head = ['Item', 'Group', 'Supplier', 'Rate per Kg', 'Lead days', 'Safety factor', 'Avg Kg/day', 'Actual Kg/day',
      'MAX Kg', 'Future Req Kg', 'Order Kg', ...shownDates.map(d => `${dmy(d)} Kg`)]
    const body = rows.map(r => [r.name, r.group, r.supplier, r.rate ?? '', r.lead ?? '', r.safety ?? '', r.avg ?? '', r.actualAvg ?? '',
      r.maxKg != null ? r.maxKg.toFixed(2) : '', r.futureKg != null ? r.futureKg.toFixed(3) : '', r.reorder != null ? r.reorder.toFixed(2) : '',
      ...shownDates.map(d => r.byDate[d] != null ? r.byDate[d].toFixed(3) : '')])
    const url = URL.createObjectURL(new Blob([toCsv([head, ...body])], { type: 'text/csv;charset=utf-8;' }))
    const a = document.createElement('a'); a.href = url; a.download = `colour-store-ims-${latest || today}.csv`; a.click(); URL.revokeObjectURL(url)
  }

  const barExtra = isBuy ? <>
    <select className="ord-sel" value={buyDays} onChange={e => setBuyDays(parseInt(e.target.value))} title="Purchases from">
      {[30, 60, 90, 0].map(n => <option key={n} value={n}>{n ? `Last ${n} days` : 'All uploads'}</option>)}</select>
    <select className="ord-sel" value={buyShow} onChange={e => setBuyShow(e.target.value as any)}>
      <option value="open">Not explained</option><option value="explained">Explained</option><option value="all">All</option></select>
    <button className="ord-btn" onClick={exportBuys}>⬇ Excel</button>
  </> : <>
    <select className="ord-sel" value={dateWin} onChange={e => setDateWin(parseInt(e.target.value))} title="Date columns shown">
      {[4, 8, 12, 31, 0].map(n => <option key={n} value={n}>{n ? `Dates: last ${n}` : 'Dates: all'}</option>)}</select>
    <button className="ord-btn" onClick={() => setOrderOpen(true)}>🧾 Order list by supplier</button>
    <button className="ord-btn" onClick={() => setMonthOpen(true)}>📅 Monthly in / out</button>
    <button className="ord-btn" onClick={exportExcel}>⬇ Excel</button>
    <button className="ord-btn" onClick={exportCsv}>⬇ CSV</button>
  </>
  const fut = future
  const legend = <>
    MAX = Avg/day × Lead × Safety (set in <a href="/setup/colour-chemical-master" style={{ color: 'var(--accent)' }}>Colour Chemical Master</a>)
    {' · '}actual = average daily fall over the last {st.actualDays} days of uploads (shown from {st.minUploads} upload days; Sundays not counted) · ⚠ = typed avg is less than half or more than double the actual
    {' · '}Runs out = stock ÷ actual avg (typed until there are enough uploads) · order today = runs out within the lead time, or empty while in use · Non-moving = stock has not fallen for {st.nonMovingDays} days
    {' · '}Future Req = recipe qty × open dyeing kg ({fut?.orders ?? 0} order{fut?.orders === 1 ? '' : 's'}) · amber = more than the stock
    {!!fut?.unmatchedNames?.length && <span title={fut.unmatchedNames.join(', ')} style={{ color: '#92400E' }}> · ⚠ {fut.unmatchedNames.length} recipe name{fut.unmatchedNames.length === 1 ? '' : 's'} not in the master: {fut.unmatchedNames.slice(0, 3).join(', ')}{fut.unmatchedNames.length > 3 ? '…' : ''}</span>}
    {!!fut?.unparsedQty?.length && <span title={fut.unparsedQty.map((x: any) => `${x.lab_no} · ${x.name}: "${x.qty}"`).join('\n')} style={{ color: '#92400E' }}> · ⚠ {fut.unparsedQty.length} recipe qty not a number (e.g. {fut.unparsedQty[0].lab_no} · {fut.unparsedQty[0].name}: "{fut.unparsedQty[0].qty}")</span>}
    {' · '}date colours: grey 0 · red &lt;33% · amber 33–66% · green 66–100% · blue above MAX · an item missing from a day's report is taken as 0 that day (the report leaves out empty items) · "·" = before its first upload · Not in any report = never uploaded
  </>

  const buyLegend = <>
    Bought in excess = the stock was above MAX on the previous upload and went up on this upload — the increase counts as a purchase made while in excess
    {' · '}Value = Bought kg × rate · Times = purchases in excess of the item in the period · Stock now / Future Req are today’s
    {' · '}Explain a purchase: Return / correction (not counted in the total), Needed for an order, Bulk / price deal, Other — explained rows move to “Explained”
  </>

  return (
    <>
      <RecordGrid code="IMS" color="#0E7490" title="Colour Store IMS"
        subtitle={`${chemicals.length} items · ${allDates.length} upload days${latest ? ` · latest ${dmy(latest)}` : ''}`}
        kpis={[{ label: 'Stock value', value: inr(stockValue) }, { label: 'Above MAX', value: inr(excessValue), color: '#1D4ED8' },
          { label: 'Non-moving', value: inr(nmValue), color: '#6D28D9' }, { label: 'Order today', value: nOrder, color: nOrder ? '#B91C1C' : undefined },
          { label: `Bought in excess · ${buyDays ? buyDays + ' d' : 'all'}`, value: inr(buyValue), color: buyValue ? '#B91C1C' : undefined }]}
        headerRight={<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {missing && <span style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', borderRadius: 8, padding: '6px 10px', fontSize: 12, fontWeight: 700 }}>
            ⚠ Today's stock report not uploaded — last {dmy(latest)}</span>}
          {canEdit && <button className={missing ? 'primary' : 'ord-btn'} onClick={() => setUploadOpen(true)}>⬆ Upload daily stock</button>}
        </div>}
        tabs={tabs} defaultTab="all" tab={tab} onTab={setTab}
        rows={[...rows, ...buys]} columns={isBuy ? buyCols : cols} idOf={r => r.id} prefPage={isBuy ? 'colour-store-ims-buy' : 'colour-store-ims'} noun={isBuy ? 'purchase' : 'item'}
        pickers={[{ key: 'sup', label: 'Supplier', of: r => r.supplier }, { key: 'ctype', label: 'Type', of: r => r.ctype }, { key: 'grp', label: 'Group', of: r => r.group }]}
        barExtra={barExtra} defaultSort={{ key: 'avg', dir: -1 }}
        searchPlaceholder="Search item, supplier, type…" searchFields={r => [r.name, r.supplier, r.ctype, r.group]}
        onRefresh={load} toast={toast} legend={isBuy ? buyLegend : legend}
        emptyText="No items in Colour Chemical Master yet — add them in Setup → Colour Chemical Master." />
      {uploadOpen && <UploadModal onClose={() => setUploadOpen(false)} onSaved={(n, d) => { setUploadOpen(false); say(`✓ ${n} rows saved for ${dmy(d)} — all matched the master`); load() }} />}
      {orderOpen && <OrderList rows={rows} latest={latest} onClose={() => setOrderOpen(false)} />}
      {monthOpen && <MonthlyInOut rows={rows} allDates={allDates} onClose={() => setMonthOpen(false)} />}
      {explain && <ExplainModal buy={explain} reasons={REASON} onClose={() => setExplain(null)} onSaved={m => { setExplain(null); say(m); load() }} />}
    </>
  )
}

// ── Upload the store's daily report (all-or-nothing against the master) ───────
function UploadModal({ onClose, onSaved }: { onClose: () => void; onSaved: (n: number, date: string) => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [date, setDate] = useState(todayYMD())
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [err, setErr] = useState<{ message: string; unmatched: string[] } | null>(null)
  const go = async () => {
    if (!file) return
    setBusy(true); setErr(null)
    try {
      const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const raw: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false })
      const rws = raw.map(r => r.map((c: any) => String(c ?? '').trim()))
      if (rws.length < 2) throw new Error('File has no data rows.')
      const NAME = 1, GROUP = 2, QTY = 10, RATE = 11
      const parsed = rws.slice(1).map(r => ({ name: r[NAME], group: r[GROUP], qty: r[QTY], rate: r[RATE] })).filter(r => r.name)
      if (!parsed.length) throw new Error('No valid rows — check column B has names and column K has Balance Qty.')
      const res = await fetch('/api/colour-store', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upload_stock', stockDate: date, rows: parsed }) }).then(r => r.json())
      if (!res.ok) {
        if (res.error === 'not_in_master') { setErr({ message: res.message, unmatched: res.unmatched || [] }); return }
        throw new Error(res.error || 'Upload failed')
      }
      onSaved(res.saved, date)
    } catch (e: any) { setErr({ message: e.message || 'Upload failed', unmatched: [] }) } finally { setBusy(false) }
  }
  return (
    <div className="modal-overlay" onClick={() => !busy && onClose()}>
      <div className="modal" style={{ maxWidth: 520 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">Upload daily stock</span><button className="small" onClick={onClose}>✕</button></div>
        <label onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) { setFile(f); setErr(null) } }}
          style={{ border: `1.5px dashed ${drag ? 'var(--text-primary)' : 'var(--border-medium)'}`, borderRadius: 10, padding: 20, display: 'flex', flexDirection: 'column',
            alignItems: 'center', gap: 6, cursor: 'pointer', marginBottom: 10, background: drag ? 'var(--bg-secondary)' : 'transparent' }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{file ? file.name : 'Drop the Consumable Trial Balance Report'}</span>
          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{file ? 'Click to choose a different file' : 'or click to choose a file · .xlsx .xls .csv'}</span>
          <input type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={e => { setFile(e.target.files?.[0] || null); setErr(null) }} />
        </label>
        <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 10 }}>B → Name · C → Group · K → Balance Qty (g) · L → Rate (per g). Every name must be in Colour Chemical Master, or nothing is saved. Uploading the same date again corrects it.</div>
        <div className="form-group" style={{ marginBottom: 12 }}><label>Stock date</label><input type="date" value={date} max={todayYMD()} onChange={e => setDate(e.target.value)} /></div>
        {err && <div style={{ background: 'var(--danger-light)', color: 'var(--danger)', borderRadius: 8, padding: '8px 12px', fontSize: 12, marginBottom: 10 }}>{err.message}
          {err.unmatched.length > 0 && <div style={{ marginTop: 6, display: 'flex', gap: 4, flexWrap: 'wrap' }}>{err.unmatched.map((u, i) =>
            <span key={i} style={{ fontSize: 11, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: 'var(--danger)', color: '#fff' }}>{u}</span>)}</div>}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="primary" onClick={go} disabled={!file || busy}>{busy ? 'Uploading…' : '⬆ Upload'}</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

// ── Order list by supplier: Order today + Below 33% + empty items still in use ─
function OrderList({ rows, latest, onClose }: { rows: any[]; latest: string | null; onClose: () => void }) {
  const [copied, setCopied] = useState('')
  const list = useMemo(() => rows.filter(r => (r.orderToday || r.status === 'crit') && r.reorder != null && r.reorder > 0), [rows])
  const groups = useMemo(() => {
    const m = new Map<string, any[]>()
    for (const r of list) { const s = r.supplier || '— No supplier set —'; if (!m.has(s)) m.set(s, []); m.get(s)!.push(r) }
    return [...m.entries()].map(([s, items]) => ({ s, items: items.sort((a, b) => a.name.localeCompare(b.name)), total: items.reduce((t, r) => t + (r.rate ? r.reorder * r.rate : 0), 0) }))
      .sort((a, b) => a.s.startsWith('—') ? 1 : b.s.startsWith('—') ? -1 : b.total - a.total)
  }, [list])
  const day = dmy(todayYMD())
  const textOf = (g: { s: string; items: any[] }) =>
    `*Order — ${g.s}* (${day})\n` + g.items.map((r, i) => `${i + 1}. ${r.name} — ${nf(Math.ceil(r.reorder), 0)} kg`).join('\n')
  const copy = async (g: any) => {
    try { await navigator.clipboard.writeText(textOf(g)); setCopied(g.s); setTimeout(() => setCopied(''), 2000) } catch { alert(textOf(g)) }
  }
  const print = (gs: any[]) => {
    const w = window.open('', '_blank'); if (!w) return
    const esc = (v: any) => String(v ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as any)[c])
    w.document.write(`<html><head><title>Order list ${day}</title><style>body{font-family:Segoe UI,Arial;font-size:12px;margin:24px}h2{font-size:15px;margin:18px 0 6px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #CBD5E1;padding:5px 8px;text-align:left}td.n,th.n{text-align:right}</style></head><body>
      <h1 style="font-size:17px">Order list — ${day}${latest ? ` (stock ${dmy(latest)})` : ''}</h1>` +
      gs.map(g => `<h2>${esc(g.s)}</h2><table><tr><th>#</th><th>Item</th><th class="n">Order kg</th><th class="n">Stock kg</th><th class="n">Rate/kg</th><th class="n">Value</th></tr>` +
        g.items.map((r: any, i: number) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td class="n">${nf(Math.ceil(r.reorder), 0)}</td><td class="n">${nf(r.stockKg, 1)}</td><td class="n">${r.rate ? nf(r.rate, 2) : ''}</td><td class="n">${r.rate ? rupees(r.reorder * r.rate) : ''}</td></tr>`).join('') +
        `<tr><td></td><td><b>Total</b></td><td></td><td></td><td></td><td class="n"><b>${rupees(g.total)}</b></td></tr></table>`).join('') + '</body></html>')
    w.document.close(); w.focus(); w.print()
  }
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 760, width: '95vw' }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">Order list by supplier — {list.length} items</span>
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}><button className="small" onClick={() => print(groups)} disabled={!groups.length}>🖨 Print all</button><button className="small" onClick={onClose}>✕</button></span></div>
        <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginBottom: 8 }}>Items to order today or below 33% of MAX · Order kg = MAX + Future Req − stock · value = Order kg × rate</div>
        <div style={{ maxHeight: '65vh', overflow: 'auto' }}>
          {!groups.length && <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-tertiary)' }}>Nothing to order.</div>}
          {groups.map(g => (
            <div key={g.s} style={{ borderBottom: '1px solid var(--border-light)', padding: '10px 4px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                <b style={{ fontSize: 13 }}>{g.s}</b><span className="ord-tiny">{g.items.length} item{g.items.length > 1 ? 's' : ''}{g.total ? ' · ' + rupees(g.total) : ''}</span>
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  <button style={rgBtn('grey')} onClick={() => print([g])}>🖨 Print</button>
                  <button style={rgBtn(copied === g.s ? 'green' : 'grey')} onClick={() => copy(g)}>{copied === g.s ? '✓ Copied' : '📋 Copy for WhatsApp'}</button>
                </span>
              </div>
              {g.items.map(r => (
                <div key={r.id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 80px 90px 100px', fontSize: 12, padding: '2px 0 2px 12px' }}>
                  <span>{r.name}{r.orderToday ? <span style={{ color: '#B91C1C', fontWeight: 700 }}> · today</span> : ''}</span>
                  <span style={{ textAlign: 'right' }}><b>{nf(Math.ceil(r.reorder), 0)} kg</b></span>
                  <span style={{ textAlign: 'right' }} className="ord-tiny">stock {nf(r.stockKg, 1)}</span>
                  <span style={{ textAlign: 'right' }} className="ord-tiny">{r.rate ? `@ ${nf(r.rate, 2)}` : 'no rate'}</span>
                  <span style={{ textAlign: 'right' }}>{r.rate ? rupees(r.reorder * r.rate) : '—'}</span>
                </div>))}
            </div>))}
        </div>
      </div>
    </div>
  )
}

// ── Month in / out from the day-to-day changes of the uploads ──────────────────
function MonthlyInOut({ rows, allDates, onClose }: { rows: any[]; allDates: string[]; onClose: () => void }) {
  const months = [...new Set(allDates.map(d => d.slice(0, 7)))].sort().reverse()
  const [month, setMonth] = useState(months[0] || '')
  const [q, setQ] = useState('')
  const name = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
  const data = useMemo(() => rows.map(r => ({ r, m: month ? monthInOut(r.pts, month) : null })).filter(x => x.m)
    .filter(x => !q.trim() || `${x.r.name} ${x.r.supplier} ${x.r.group}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => b.m!.outward - a.m!.outward), [rows, month, q])
  const xl = () => {
    const head = ['Item', 'Group', 'Supplier', 'Opening kg', 'Inward kg', 'Outward kg', 'Balance kg', 'Upload days']
    const ws = XLSX.utils.aoa_to_sheet([head, ...data.map(({ r, m }) => [r.name, r.group, r.supplier, m!.opening, m!.inward, m!.outward, m!.balance, m!.uploads])])
    ws['!cols'] = head.map((_, i) => ({ wch: i === 0 ? 40 : 13 }))
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, month); XLSX.writeFile(wb, `Colour_Store_in_out_${month}.xlsx`)
  }
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 900, width: '95vw' }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">Monthly in / out</span>
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <select className="ord-sel" value={month} onChange={e => setMonth(e.target.value)}>{months.map(m => <option key={m} value={m}>{name(m)}</option>)}</select>
            <input className="ord-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search…" style={{ width: 180 }} />
            <button className="small" onClick={xl} disabled={!data.length}>⬇ Excel</button><button className="small" onClick={onClose}>✕</button></span></div>
        <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginBottom: 8 }}>From the daily uploads: a rise = inward, a fall = outward (an inward and outward on the same day can't be seen) · Opening = last upload before the month (or the first of the month) · kg</div>
        <div style={{ maxHeight: '65vh', overflow: 'auto' }}>
          <table className="ord-grid mc-grid" style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
            <thead><tr className="h"><th>Item</th><th>Supplier</th><th className="num">Opening</th><th className="num">Inward</th><th className="num">Outward</th><th className="num">Balance</th><th className="num">Days</th></tr></thead>
            <tbody>{data.map(({ r, m }, i) => (
              <tr key={r.id} className={i % 2 ? 'odd' : ''}>
                <td><b>{r.name}</b><div className="ord-tiny">{r.group}</div></td><td>{r.supplier || <span className="ord-nil">—</span>}</td>
                <td className="num">{nf(m!.opening, 1)}</td><td className="num" style={{ color: '#15803D' }}>{m!.inward ? '+' + nf(m!.inward, 1) : '0'}</td>
                <td className="num" style={{ color: '#B91C1C' }}>{m!.outward ? '−' + nf(m!.outward, 1) : '0'}</td><td className="num"><b>{nf(m!.balance, 1)}</b></td><td className="num">{m!.uploads}</td>
              </tr>))}</tbody>
          </table>
          {!data.length && <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-tertiary)' }}>No uploads in this month.</div>}
        </div>
      </div>
    </div>
  )
}

// ── Explain a purchase made in excess (one note per item and upload day) ──────
function ExplainModal({ buy, reasons, onClose, onSaved }: { buy: any; reasons: Record<string, string>; onClose: () => void; onSaved: (msg: string) => void }) {
  const [reason, setReason] = useState<string>(buy.note?.reason || '')
  const [remark, setRemark] = useState<string>(buy.note?.remark || '')
  const [busy, setBusy] = useState(false)
  const send = async (clear: boolean) => {
    if (!clear && !reason) { alert('Pick a reason.'); return }
    if (!clear && reason === 'other' && !remark.trim()) { alert('Write a remark for "Other".'); return }
    setBusy(true)
    const res = await fetch('/api/colour-store', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'excess_note', chemicalId: buy.chemId, stockDate: buy.date, reason: clear ? null : reason, remark: remark.trim() }) })
      .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    setBusy(false)
    if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return }
    onSaved(clear ? `✓ ${buy.name} ${dm(buy.date)}: explanation removed` : `✓ ${buy.name} ${dm(buy.date)}: explained`)
  }
  return (
    <div className="modal-overlay" onClick={() => !busy && onClose()}>
      <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">Explain purchase</span><button className="small" onClick={onClose}>✕</button></div>
        <div style={{ fontSize: 13, marginBottom: 12, lineHeight: 1.5 }}>
          <b>{buy.name}</b> · {dmy(buy.date)}<br />
          <span style={{ color: 'var(--text-secondary)' }}>{nf(buy.prev, 1)} kg on {dm(buy.prevDate)} (MAX {nf(buy.maxKg, 0)}) → {nf(buy.kg, 1)} kg · bought <b style={{ color: '#B91C1C' }}>+{nf(buy.inc, 1)} kg</b>{buy.buyValue != null ? ` · ${rupees(buy.buyValue)}` : ''}</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
          {Object.entries(reasons).map(([k, l]) => (
            <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', padding: '6px 10px', borderRadius: 8,
              border: '1px solid ' + (reason === k ? 'var(--accent)' : 'var(--border-light)'), background: reason === k ? 'var(--accent-light)' : 'transparent' }}>
              <input type="radio" name="reason" checked={reason === k} onChange={() => setReason(k)} style={{ width: 'auto' }} />{l}
            </label>))}
        </div>
        <div className="form-group" style={{ marginBottom: 12 }}><label>Remark{reason === 'other' ? ' *' : ''}</label>
          <textarea rows={2} value={remark} onChange={e => setRemark(e.target.value)} placeholder="e.g. order DYE26-0412 needs 300 kg" /></div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="primary" onClick={() => send(false)} disabled={busy}>{busy ? 'Saving…' : '✓ Save'}</button>
          {buy.note && <button onClick={() => send(true)} disabled={busy}>Remove explanation</button>}
          <button onClick={onClose} style={{ marginLeft: 'auto' }}>Cancel</button>
        </div>
      </div>
    </div>
  )
}
