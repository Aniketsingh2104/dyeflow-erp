'use client'
// AI Assistant — two things only:
//   Lists           ready-made lists worked out by DyeFlow itself (lib/reportQueries.ts on
//                   /api/snapshot). Click a list, or type / speak a question and the AI picks
//                   the list and fills its boxes. The AI never writes a number: if no list
//                   fits, it says so. New lists are added to lib/reportQueries.ts.
//   Customer Reply  a status message for a party. The facts come from DyeFlow (shown on the
//                   page); the AI only writes the wording.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import RecordGrid, { RGCol } from '@/components/RecordGrid'
import { todayIST } from '@/lib/istDate'
import { QUERY_LIBRARY, QUERY_CATALOG, REPORT_LIST, ReportDef, ReportResult, DbSnapshot } from '@/lib/reportQueries'

// ── voice input (Chrome): speak the question ─────────────────────────────────
function useVoiceInput(onResult: (text: string) => void, lang: string) {
  const [listening, setListening] = useState(false)
  const [supported, setSupported] = useState(false)
  const [error, setError] = useState('')
  const ref = useRef<any>(null)
  useEffect(() => { setSupported(!!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)) }, [])
  const start = useCallback(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SR) { setError('Voice is not supported in this browser. Use Chrome.'); return }
    const r = new SR(); ref.current = r
    r.lang = lang; r.continuous = false; r.interimResults = false; r.maxAlternatives = 1
    r.onstart = () => { setListening(true); setError('') }
    r.onresult = (e: any) => { setListening(false); onResult(e.results[0][0].transcript) }
    r.onerror = (e: any) => { setListening(false)
      setError(e.error === 'not-allowed' ? 'Microphone access denied. Allow the mic in browser settings.' : e.error === 'no-speech' ? 'No speech heard. Try again.' : `Voice error: ${e.error}`) }
    r.onend = () => setListening(false)
    r.start()
  }, [onResult, lang])
  const stop = useCallback(() => { ref.current?.stop(); setListening(false) }, [])
  return { listening, supported, error, start, stop }
}

async function askAi(system: string, messages: { role: string; content: string }[], max_tokens: number): Promise<string> {
  const res = await fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages, system, max_tokens }) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `AI error ${res.status}`)
  return (data.content || []).filter((c: any) => c.type === 'text' || c.text).map((c: any) => c.text).join('') || ''
}
function parseJson(raw: string): any | null {
  const t = raw.trim()
  try { return JSON.parse(t) } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}')
  if (a !== -1 && b > a) { try { return JSON.parse(t.slice(a, b + 1)) } catch {} }
  return null
}
const GROUPS: ReportDef['group'][] = ['Batches', 'Orders', 'FOB and Faulty']
const GROUP_COLOR: Record<string, string> = { Batches: '#185FA5', Orders: '#047857', 'FOB and Faulty': '#B45309' }
const numLike = (v: any) => typeof v === 'number' || /^-?[\d,]+(\.\d+)?( ?(kg|days?|%|days overdue))?$/i.test(String(v).trim())
const numOf = (v: any) => typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''))
const STATUS_WORDS: Record<string, string> = { new: 'received, not started', pending: 'received, not started', assigned: 'with the supervisor', splitting: 'being planned',
  'in-process': 'in production', hold: 'on hold', done: 'completed', cancelled: 'cancelled' }
const dmy = (ymd: string) => ymd ? ymd.slice(0, 10).split('-').reverse().join('/') : ''

export default function AiAssistantPage() {
  const [view, setView] = useState<'lists' | 'reply'>('lists')
  const [db, setDb] = useState<DbSnapshot | null>(null)
  const [dbErr, setDbErr] = useState('')
  const [loadedAt, setLoadedAt] = useState('')

  const loadDb = useCallback(async () => {
    const res = await fetch('/api/snapshot', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (!res?.ok) { setDbErr(res?.error || 'Could not load the factory data — try again'); return null }
    setDbErr(''); setDb(res.db); setLoadedAt(res.meta?.generatedAt || new Date().toISOString()); return res.db as DbSnapshot
  }, [])
  useEffect(() => { loadDb() }, [loadDb])

  // ── Lists ──────────────────────────────────────────────────────────────────
  const [def, setDef] = useState<ReportDef>(REPORT_LIST[0])
  const [params, setParams] = useState<Record<string, any>>({})
  const [result, setResult] = useState<ReportResult | null>(null)
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState<{ kind: 'info' | 'warn'; text: string; chips?: string[] } | null>(null)
  const [lang, setLang] = useState<'hi-IN' | 'en-IN'>('hi-IN')

  const procs = useMemo(() => (db?.processList || []).filter((p: any) => p.enabled !== false), [db])
  const procName = useCallback((code: string) => procs.find((p: any) => p.code === code)?.name || code, [procs])
  const defaults = useCallback((d: ReportDef) => Object.fromEntries((d.params || []).map(p => [p.key, p.def ?? (p.kind === 'process' ? procs[0]?.code || '' : '')])), [procs])

  const run = useCallback((d: ReportDef, p: Record<string, any>, data: DbSnapshot | null = db) => {
    if (!data) return
    for (const q of d.params || []) if (!q.optional && (p[q.key] === '' || p[q.key] == null)) { setResult(null); setNote({ kind: 'warn', text: `Fill “${q.label}” and click Show.` }); return }
    const full = { ...p }
    if (full.processCode) full.processName = procName(full.processCode)
    for (const q of d.params || []) if (q.kind === 'days') full[q.key] = Math.max(0, parseInt(full[q.key], 10) || 0)
    try { setResult(QUERY_LIBRARY[d.fn](full, data)) } catch (e: any) { setResult(null); setNote({ kind: 'warn', text: 'This list could not be worked out: ' + (e?.message || 'error') }) }
  }, [db, procName])

  const pick = (d: ReportDef) => { const p = defaults(d); setDef(d); setParams(p); setNote(null); run(d, p) }
  // first load: show the first list
  const first = useRef(true)
  useEffect(() => { if (db && first.current) { first.current = false; const p = defaults(REPORT_LIST[0]); setParams(p); run(REPORT_LIST[0], p, db) } }, [db])   // eslint-disable-line react-hooks/exhaustive-deps

  const ask = async (text?: string) => {
    const q = (text ?? question).trim(); if (!q || asking || !db) return
    setAsking(true); setNote(null)
    try {
      const system = `You pick ONE ready-made list for a dyeing factory's question. You never answer with numbers yourself.

PROCESS CODES (code=name): ${procs.map((p: any) => `${p.code}=${p.name}`).join(', ')}
SUPERVISORS: ${(db.supervisors || []).map((s: any) => s.name).join(', ')}
${QUERY_CATALOG}

Reply with ONLY a raw JSON object, nothing before or after:
{"type":"run","fn":"functionName","params":{...}}     when one list answers the question
{"type":"clarify","question":"...","suggestions":["...","..."]}     when a detail is missing (which process, how many days)
{"type":"none"}     when no list above answers it
The question may be in English, Hindi or Hinglish.`
      const parsed = parseJson(await askAi(system, [{ role: 'user', content: q }], 300))
      const d = parsed?.type === 'run' ? REPORT_LIST.find(x => x.fn === parsed.fn) : null
      if (d) { const p = { ...defaults(d), ...(parsed.params || {}) }; setDef(d); setParams(p); run(d, p); setNote({ kind: 'info', text: `Showing “${d.label}” for: ${q}` }) }
      else if (parsed?.type === 'clarify') setNote({ kind: 'info', text: parsed.question || 'Please give more detail.', chips: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 4) : [] })
      else setNote({ kind: 'warn', text: 'There is no list for that yet. Pick one of the lists below — new lists can be added when you need them.' })
    } catch (e: any) { setNote({ kind: 'warn', text: `The AI could not be reached (${e?.message || 'error'}). The lists below still work — click one.` }) }
    finally { setAsking(false) }
  }
  const voice = useVoiceInput(t => { setQuestion(t); setTimeout(() => ask(t), 300) }, lang)

  const rows = useMemo(() => (result?.rows || []).map((r, i) => ({ __i: String(i), cells: r })), [result])
  const cols: RGCol[] = useMemo(() => (result?.columns || []).map((label, i) => {
    const num = rows.length > 0 && rows.every(r => r.cells[i] === '-' || r.cells[i] === '' || numLike(r.cells[i]))
    const longest = Math.max(label.length, ...rows.slice(0, 200).map(r => String(r.cells[i] ?? '').length))
    return { key: 'c' + i, label, width: Math.max(84, Math.min(260, longest * 7.4 + 30)), num, pin: i === 0,
      text: (r: any) => String(r.cells[i] ?? ''), sort: (r: any) => num ? (isNaN(numOf(r.cells[i])) ? -1 : numOf(r.cells[i])) : String(r.cells[i] ?? ''),
      render: (r: any) => r.cells[i] === '-' || r.cells[i] === '' || r.cells[i] == null ? <span className="ord-nil">—</span> : i === 0 ? <b>{r.cells[i]}</b> : r.cells[i] } as RGCol
  }), [result, rows])

  const exportExcel = async () => {
    if (!result) return
    const XLSX = await import('xlsx')
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([result.columns, ...result.rows]), 'List')
    XLSX.writeFile(wb, `${result.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')}.xlsx`)
  }

  const inp: React.CSSProperties = { fontSize: 12.5, padding: '5px 8px', border: '1px solid var(--border-medium)', borderRadius: 7, background: 'var(--bg-primary)' }
  const switcher = (
    <div className="ord-tabs">
      <button className={'ord-tab' + (view === 'lists' ? ' cur' : '')} onClick={() => setView('lists')}><b>{REPORT_LIST.length}</b>Lists</button>
      <button className={'ord-tab' + (view === 'reply' ? ' cur' : '')} onClick={() => setView('reply')}>Customer Reply</button>
    </div>)

  if (view === 'reply') return <CustomerReply db={db} dbErr={dbErr} switcher={switcher} reload={loadDb} />

  const above = (
    <div style={{ flexShrink: 0, marginBottom: 8 }}>
      {dbErr && <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>{dbErr}</div>}
      {/* ask */}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <input value={question} onChange={e => setQuestion(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ask() }}
          placeholder="Type a question — e.g. batches stuck at dyeing more than 3 days · CKU ke batch kahan hain · orders due this week"
          style={{ ...inp, flex: 1, padding: '8px 12px', fontSize: 13 }} />
        {voice.supported && <>
          <select value={lang} onChange={e => setLang(e.target.value as any)} style={{ ...inp, width: 86 }} title="Language you will speak"><option value="hi-IN">Hindi</option><option value="en-IN">English</option></select>
          <button className={'ord-btn' + (voice.listening ? ' on' : '')} onClick={voice.listening ? voice.stop : voice.start} title="Speak the question">{voice.listening ? '■ Stop' : '🎤 Speak'}</button></>}
        <button className="ord-btn pri" onClick={() => ask()} disabled={asking || !db || !question.trim()} style={{ padding: '7px 16px' }}>{asking ? 'Finding…' : 'Ask'}</button>
      </div>
      {voice.error && <div className="ord-tiny" style={{ color: '#B91C1C', marginBottom: 6 }}>{voice.error}</div>}
      {note && <div style={{ background: note.kind === 'warn' ? '#FEF3C7' : 'var(--accent-light)', border: '1px solid ' + (note.kind === 'warn' ? '#F59E0B' : 'var(--accent)'), color: note.kind === 'warn' ? '#92400E' : 'var(--accent)',
        borderRadius: 8, padding: '7px 12px', fontSize: 12, fontWeight: 600, marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span>{note.text}</span>
        {(note.chips || []).map(c => <button key={c} className="ord-btn" onClick={() => { setQuestion(c); ask(c) }}>{c}</button>)}
      </div>}
      {/* the lists */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        {GROUPS.map(g => (
          <div key={g} style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '8px 10px' }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: GROUP_COLOR[g], textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>{g}</div>
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              {REPORT_LIST.filter(d => d.group === g).map(d => <button key={d.fn} className={'ord-btn' + (def.fn === d.fn ? ' on' : '')} title={d.hint} onClick={() => pick(d)}>{d.label}</button>)}
            </div>
          </div>))}
      </div>
      {/* the picked list's boxes */}
      {(def.params || []).length > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8, background: 'var(--bg-secondary)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '7px 12px' }}>
          <b style={{ fontSize: 12.5 }}>{def.label}</b>
          {(def.params || []).map(p => <label key={p.key} style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', gap: 5, alignItems: 'center' }}>{p.label}
            {p.kind === 'process' ? <select value={params[p.key] || ''} onChange={e => setParams(v => ({ ...v, [p.key]: e.target.value }))} style={{ ...inp, width: 150 }}>{procs.map((x: any) => <option key={x.code} value={x.code}>{x.name}</option>)}</select>
              : p.kind === 'days' ? <input type="number" min={0} value={params[p.key] ?? ''} onChange={e => setParams(v => ({ ...v, [p.key]: e.target.value }))} style={{ ...inp, width: 70 }} />
              : p.kind === 'fobType' ? <select value={params[p.key] || ''} onChange={e => setParams(v => ({ ...v, [p.key]: e.target.value }))} style={{ ...inp, width: 120 }}><option value="">All</option><option value="dyeing">Dyeing</option><option value="rolling">Rolling</option></select>
              : p.kind === 'groupBy' ? <select value={params[p.key] || ''} onChange={e => setParams(v => ({ ...v, [p.key]: e.target.value }))} style={{ ...inp, width: 150 }}><option value="">Show each order</option><option value="supervisor">Supervisor</option><option value="party">Party</option><option value="machine">Machine</option></select>
              : <input value={params[p.key] || ''} onChange={e => setParams(v => ({ ...v, [p.key]: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') run(def, params) }} placeholder="e.g. CKU or DYE26-0112" style={{ ...inp, width: 200 }} />}
          </label>)}
          <button className="ord-btn pri" onClick={() => { setNote(null); run(def, params) }}>Show</button>
        </div>)}
    </div>)

  return (
    <RecordGrid key={def.fn + '|' + (result?.columns || []).join('|')} code="AI" color="#6D28D9" title="AI Assistant"
      subtitle={result ? `${result.title} · ${result.summary || ''}` : 'Pick a list, or type a question'}
      kpis={[]} tabs={[{ key: 'all', label: 'rows', match: () => true }]} defaultTab="all"
      headerRight={switcher} above={above}
      rows={rows} columns={cols} idOf={r => r.__i} prefPage={`ai-list-${def.fn}`} noun="row"
      searchPlaceholder="Search in this list…" searchFields={r => r.cells}
      barExtra={<button className="ord-btn" onClick={exportExcel} disabled={!result || !rows.length}>⬇ Excel</button>}
      onRefresh={async () => { const d = await loadDb(); if (d) run(def, params, d) }}
      legend={<>Every number here is worked out by DyeFlow, not by the AI — the AI only picks which list to show · done and cancelled orders are left out · dispatch date = the Date Calculator&apos;s Final Dispatch{loadedAt ? ` · data as of ${new Date(loadedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}</>}
      emptyText={!db ? (dbErr ? 'No data.' : 'Loading…') : result ? 'Nothing in this list right now.' : 'Pick a list above.'} />
  )
}

// ── Customer Reply ───────────────────────────────────────────────────────────
function CustomerReply({ db, dbErr, switcher, reload }: { db: DbSnapshot | null; dbErr: string; switcher: React.ReactNode; reload: () => Promise<any> }) {
  const [q, setQ] = useState('')
  const [tone, setTone] = useState<'friendly' | 'formal'>('friendly')
  const [lang, setLang] = useState<'english' | 'hindi' | 'hinglish'>('english')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)
  const procName = (code: string) => (db?.processList || []).find((p: any) => p.code === code)?.name || code

  const facts = useMemo(() => {
    const t = q.trim().toLowerCase(); if (!t || !db) return []
    const today = todayIST()
    return (db.orders || []).filter((o: any) => String(o.orderNumber || '').toLowerCase().includes(t) || String(o.party || '').toLowerCase().includes(t)).slice(0, 15).map((o: any) => {
      const open = (o.splits || []).filter((b: any) => !b.fmsDone)
      const at: Record<string, number> = {}
      for (const b of open) { const k = b.fmsCurrentProcess ? procName(b.fmsCurrentProcess) : 'not started'; at[k] = (at[k] || 0) + 1 }
      const where = !(o.splits || []).length ? 'not split into batches yet' : !open.length ? 'all batches finished'
        : Object.entries(at).map(([k, n]) => `${n} batch${n === 1 ? '' : 'es'} ${k === 'not started' ? k : 'at ' + k}`).join(', ')
      return { order: o.orderNumber, party: o.party, article: o.article, color: o.color, kg: o.qtyKg, status: STATUS_WORDS[o.status] || o.status,
        where, hold: o.status === 'hold' ? o.holdReason : '',
        // a finished order has no date to promise; a date that has passed must not be promised again
        dispatch: o.status === 'done' ? 'completed' : o.status === 'cancelled' ? '—' : !o.dispatchDate ? 'not planned yet'
          : o.dispatchDate < today ? `was ${dmy(o.dispatchDate)} — date has passed` : dmy(o.dispatchDate) }
    })
  }, [q, db])   // eslint-disable-line react-hooks/exhaustive-deps

  const generate = async () => {
    if (!q.trim()) { setErr('Type a party name or an order number.'); return }
    if (!facts.length) { setErr(`No order found for “${q.trim()}”.`); return }
    setBusy(true); setErr(''); setMsg('')
    try {
      const system = `You write a status message from a dyeing factory to its customer. ${tone === 'formal' ? 'Use formal, respectful business language.' : 'Use a warm, friendly, reassuring tone.'} ${
        lang === 'hindi' ? 'Write in Hindi (Devanagari script).' : lang === 'hinglish' ? 'Write in Hinglish (Hindi and English mixed, roman script, the way people WhatsApp in India).' : 'Write in professional English.'}
Use ONLY the facts given. Do not add, change or guess any number, date, status or process. If the dispatch date says "not planned yet", say the date will be shared soon. If it says the date has passed, apologise for the delay and say a revised date will be shared — do not promise the old date.
Give each order's status, where it is now, and its dispatch date. Ready to send on WhatsApp — no placeholders, no headings.`
      const lines = facts.map(f => `${f.order} | ${f.party} | ${f.article} | ${f.color} | ${f.kg} kg | status: ${f.status}${f.hold ? ` (${f.hold})` : ''} | now: ${f.where} | dispatch: ${f.dispatch}`)
      setMsg((await askAi(system, [{ role: 'user', content: `FACTS:\n${lines.join('\n')}` }], 800)).trim() || '(no reply)')
    } catch (e: any) { setErr(`The AI could not be reached (${e?.message || 'error'}). Try again.`) }
    finally { setBusy(false) }
  }
  const th: React.CSSProperties = { padding: '7px 10px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', borderBottom: '1px solid var(--border-light)', whiteSpace: 'nowrap' }
  const td: React.CSSProperties = { padding: '7px 10px', fontSize: 12, borderBottom: '1px solid var(--border-light)', verticalAlign: 'top' }
  const inp: React.CSSProperties = { fontSize: 12.5, padding: '6px 9px', border: '1px solid var(--border-medium)', borderRadius: 7, background: 'var(--bg-primary)' }

  return (
    <div className="content" style={{ padding: '12px 20px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 42, height: 42, padding: '0 8px', borderRadius: 10, background: '#6D28D9', color: '#fff', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>AI</div>
        <div><div style={{ fontSize: 19, fontWeight: 800 }}>AI Assistant</div><div className="ord-tiny" style={{ fontSize: 12 }}>Customer Reply · a status message for a party — the facts are DyeFlow&apos;s, the AI writes the wording</div></div>
        <div style={{ marginLeft: 'auto' }}>{switcher}</div>
      </div>
      {dbErr && <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>{dbErr}</div>}
      <div className="ord-bar">
        <input className="ord-search" value={q} onChange={e => { setQ(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') generate() }} placeholder="Party name or order number — e.g. CKU or DYE26-0112" style={{ maxWidth: 380 }} />
        <select value={tone} onChange={e => setTone(e.target.value as any)} style={{ ...inp, width: 110 }}><option value="friendly">Friendly</option><option value="formal">Formal</option></select>
        <select value={lang} onChange={e => setLang(e.target.value as any)} style={{ ...inp, width: 110 }}><option value="english">English</option><option value="hindi">Hindi</option><option value="hinglish">Hinglish</option></select>
        <button className="ord-btn pri" onClick={generate} disabled={busy || !db}>{busy ? 'Writing…' : 'Write message'}</button>
        <span className="ord-tiny" style={{ marginLeft: 6 }}>{q.trim() ? `${facts.length} order${facts.length === 1 ? '' : 's'} found${facts.length === 15 ? ' (first 15)' : ''}` : ''}</span>
        <button className="ord-btn" style={{ marginLeft: 'auto' }} onClick={() => reload()} title="Load the latest data">⟳</button>
      </div>
      {err && <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 8, padding: '7px 12px', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.5fr) minmax(0, 1fr)', gap: 12, alignItems: 'start' }}>
        <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto' }}>
          <div style={{ padding: '9px 12px', fontSize: 12.5, fontWeight: 700, borderBottom: '1px solid var(--border-light)' }}>Facts the message is written from</div>
          {!facts.length ? <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 13 }}>{q.trim() ? 'No order found.' : 'Type a party name or an order number.'}</div> : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead style={{ background: 'var(--bg-secondary)' }}><tr>{['Order', 'Party', 'Article', 'Colour', 'Kg', 'Status', 'Where now', 'Dispatch'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>{facts.map(f => <tr key={f.order}>
                <td style={td}><b style={{ color: 'var(--accent)' }}>{f.order}</b></td><td style={td}>{f.party}</td><td style={td}>{f.article}</td><td style={td}><b>{f.color}</b></td>
                <td style={{ ...td, textAlign: 'right' }}>{f.kg}</td><td style={td}>{f.status}{f.hold && <div className="ord-tiny">{f.hold}</div>}</td><td style={td}>{f.where}</td>
                <td style={{ ...td, color: f.dispatch === 'not planned yet' ? 'var(--text-tertiary)' : f.dispatch.includes('passed') ? '#B91C1C' : undefined }}>{f.dispatch}</td></tr>)}</tbody>
            </table>)}
        </div>
        <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10 }}>
          <div style={{ padding: '9px 12px', fontSize: 12.5, fontWeight: 700, borderBottom: '1px solid var(--border-light)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>Message</span><span style={{ flex: 1 }} />
            {msg && <>
              <button className="ord-btn" onClick={() => navigator.clipboard.writeText(msg).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2500) }).catch(() => alert('Could not copy — select the text and copy it by hand.'))}>{copied ? '✓ Copied' : '📋 Copy'}</button>
              <button className="ord-btn" onClick={generate} disabled={busy}>↻ Write again</button>
              <a href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer"><button className="ord-btn pri">Open WhatsApp</button></a></>}
          </div>
          <div style={{ padding: '12px 14px', fontSize: 13, lineHeight: 1.65, whiteSpace: 'pre-wrap', minHeight: 160, color: msg ? 'var(--text-primary)' : 'var(--text-tertiary)' }}>
            {busy ? 'Writing the message…' : msg || 'The message appears here. Read it against the facts before you send it.'}</div>
        </div>
      </div>
      <div className="ord-tiny" style={{ marginTop: 10 }}>Orders open now, and ones closed in the last 90 days · dispatch date = the Date Calculator&apos;s Final Dispatch · the AI is told to use only the facts shown; still read the message before sending.</div>
    </div>
  )
}
