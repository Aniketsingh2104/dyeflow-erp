'use client'
// Setup → Mail Log (admin only): the mail switches on top, every mail DyeFlow
// sent or tried to send below. A mail that is switched OFF cannot be sent
// from anywhere — not by an event, a schedule or the Test button (lib/mailer.ts).
import { useCallback, useEffect, useState } from 'react'

const when = (v: any) => v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''

export default function MailLogPage() {
  const [sw, setSw] = useState<any>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [askAll, setAskAll] = useState<boolean | null>(null)
  const [msg, setMsg] = useState('')
  const [testTo, setTestTo] = useState('')
  const [recDraft, setRecDraft] = useState<Record<string, string>>({})
  const [rows, setRows] = useState<any[] | null>(null)
  const [hasNext, setHasNext] = useState(false)
  const [page, setPage] = useState(1)
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [kind, setKind] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState('')
  const [open, setOpen] = useState<any>(null)
  const [listErr, setListErr] = useState('')

  const loadSw = useCallback(() => fetch('/api/mail-log?view=switches', { cache: 'no-store' }).then(r => r.json())
    .then(j => { if (j.ok) { setSw(j); setRecDraft(Object.fromEntries(Object.entries(j.recipients || {}).map(([k, v]: any) => [k, (v || []).join(', ')]))) } else setMsg(j.error || 'Could not load') }), [])
  const loadRows = useCallback(() => {
    const p = new URLSearchParams({ page: String(page), size: '50', ...(q ? { q } : {}), ...(status ? { status } : {}), ...(kind ? { kind } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) })
    fetch(`/api/mail-log?${p}`, { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (j.ok) { setRows(j.rows); setHasNext(j.hasNext); setListErr('') } else { setRows([]); setListErr(j.error || 'Could not load') }
    }).catch(() => setListErr('Network error'))
  }, [page, q, status, kind, from, to])
  useEffect(() => { loadSw() }, [loadSw])
  useEffect(() => { const t = setTimeout(loadRows, 250); return () => clearTimeout(t) }, [loadRows])
  useEffect(() => { setPage(1) }, [q, status, kind, from, to])

  const post = async (body: any, key: string) => {
    setBusy(key); setMsg('')
    try {
      const j = await fetch('/api/mail-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
      if (!j.ok) { setMsg('⚠ ' + (j.error || 'Not saved')); return false }
      if (j.kinds) setSw(j)
      return true
    } catch { setMsg('⚠ Network error'); return false }
    finally { setBusy(null); setAskAll(null) }
  }
  const sendTest = async () => { if (await post({ action: 'test', to: testTo }, 'test')) { setMsg(`✓ Test mail sent to ${testTo} — check the inbox (and spam).`); loadRows() } else loadRows() }
  const openRow = (id: number) => fetch(`/api/mail-log?id=${id}`, { cache: 'no-store' }).then(r => r.json()).then(j => j.ok && setOpen(j.row))

  const inp: React.CSSProperties = { padding: '6px 9px', fontSize: 12, border: '1px solid var(--border-medium)', borderRadius: 5, background: 'var(--bg-primary)', color: 'var(--text-primary)', width: 'auto' }
  const th: React.CSSProperties = { padding: '8px 10px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', borderBottom: '1px solid var(--border-light)', whiteSpace: 'nowrap', background: 'var(--bg-secondary)' }
  const td: React.CSSProperties = { padding: '7px 10px', fontSize: 12, borderBottom: '1px solid var(--border-light)', verticalAlign: 'top' }
  const pill = (on: boolean) => <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 9px', borderRadius: 10, background: on ? '#D1FAE5' : '#FEE2E2', color: on ? '#065F46' : '#991B1B' }}>{on ? 'ON' : 'OFF'}</span>

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      <div style={{ fontSize: 20, fontWeight: 800, marginBottom: 2 }}>📧 Mail Log</div>
      <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 }}>Every mail DyeFlow sent or tried to send. The switches decide which mails may go — a mail switched OFF cannot go from anywhere.</div>
      {sw && <div style={{ fontSize: 12, marginBottom: 10, color: sw.mail?.ok ? 'var(--text-secondary)' : '#B91C1C', fontWeight: sw.mail?.ok ? 400 : 700 }}>
        {sw.mail?.ok ? 'Mails go out through Brevo.' : `Email is not set up on the server — add ${(sw.mail?.missing || []).join(', ')} in Vercel → Settings → Environment Variables, then redeploy.`}</div>}
      {msg && <div style={{ fontSize: 13, fontWeight: 600, padding: '8px 12px', borderRadius: 8, marginBottom: 10, background: msg.startsWith('✓') ? 'var(--success-light)' : '#FEF2F2', color: msg.startsWith('✓') ? 'var(--success)' : '#991B1B' }}>{msg}</div>}

      {sw && <div className="card" style={{ padding: 14, marginBottom: 14, border: '1px solid var(--border-light)', borderRadius: 10, background: 'var(--bg-primary)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <span style={{ fontWeight: 800 }}>Mail switches</span>
          <span>All mails: {pill(sw.all)}</span>
          <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>{sw.all ? 'Each mail below goes only while its own switch is ON.' : 'No mail can go — not from any event, schedule or Test button — until this is switched ON.'}</span>
          <button className={sw.all ? 'small' : 'small primary'} style={{ marginLeft: 'auto' }} disabled={busy !== null} onClick={() => setAskAll(!sw.all)}>{sw.all ? 'Switch ALL mails OFF' : 'Switch ALL mails ON'}</button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
            <thead><tr>{['Mail', 'Goes to', 'When', 'Switch', ''].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{sw.kinds.map((k: any) => <tr key={k.key}>
              <td style={{ ...td, fontWeight: 700 }}>{k.label}
                {(k.key === 'lab_monthly' || k.key === 'lab_health') && <div style={{ marginTop: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input value={recDraft[k.key] || ''} onChange={e => setRecDraft(p => ({ ...p, [k.key]: e.target.value }))} placeholder="emails, separated by commas" style={{ ...inp, width: 280 }} />
                  <button className="xs" disabled={busy !== null} onClick={async () => { if (await post({ action: 'recipients', kind: k.key, list: recDraft[k.key] || '' }, 'rec')) setMsg('✓ Report recipients saved') }}>Save</button>
                </div>}
              </td>
              <td style={td}>{k.to}</td>
              <td style={{ ...td, color: 'var(--text-secondary)' }}>{k.when}</td>
              <td style={td}>{pill(k.on)}{k.on && !sw.all && <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>held by ALL OFF</div>}</td>
              <td style={td}><button className="xs" disabled={busy !== null} onClick={() => post({ action: 'switch', kind: k.key, enabled: !k.on }, k.key)}>{busy === k.key ? 'Switching…' : k.on ? 'Switch OFF' : 'Switch ON'}</button></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, fontWeight: 700 }}>Test mail to</span>
          <input value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="you@company.com" style={{ ...inp, width: 240 }} />
          <button className="small" disabled={busy !== null || !testTo.trim()} onClick={sendTest}>{busy === 'test' ? 'Sending…' : 'Send test mail'}</button>
          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>Works only while ALL mails is ON — tip: switch every kind OFF, switch ALL ON, send the test, then switch ON the kinds you want.</span>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 8 }}>Every change of a switch is written in the Audit Log. A mail that fails or is switched off never stops the Lab work that caused it.</div>
      </div>}

      {askAll !== null && <div className="modal-overlay" onClick={() => setAskAll(null)}>
        <div className="modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
          <div className="modal-header"><span className="modal-title">{askAll ? 'Switch ALL mails ON?' : 'Switch ALL mails OFF?'}</span></div>
          <div style={{ fontSize: 13, marginBottom: 14 }}>{askAll ? 'Mails can go again — each kind only while its own switch is ON. Check the list before you say yes.'
            : 'No mail will go from DyeFlow — not from any event, not the morning summary, not the Test button — until you switch this ON again. Everything else keeps working.'}</div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button onClick={() => setAskAll(null)}>Cancel</button>
            <button className="primary" disabled={busy === 'all'} onClick={() => post({ action: 'switch', all: askAll }, 'all')}>{busy === 'all' ? 'Switching…' : askAll ? 'Yes, switch all ON' : 'Yes, switch all OFF'}</button>
          </div>
        </div>
      </div>}

      <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search to, subject, request, error, sender…" style={{ ...inp, width: 280 }} />
        <select value={status} onChange={e => setStatus(e.target.value)} style={inp}><option value="">Sent + failed</option><option value="SENT">Sent</option><option value="FAILED">Failed</option></select>
        <select value={kind} onChange={e => setKind(e.target.value)} style={inp}><option value="">Every mail</option>{(sw?.kinds || []).map((k: any) => <option key={k.key} value={k.key}>{k.label}</option>)}</select>
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} style={inp} /> <span style={{ fontSize: 11 }}>to</span>
        <input type="date" value={to} onChange={e => setTo(e.target.value)} style={inp} />
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}>
          <button className="xs" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>‹ Prev</button>
          <span style={{ fontSize: 12, fontWeight: 700 }}>Page {page}</span>
          <button className="xs" disabled={!hasNext} onClick={() => setPage(p => p + 1)}>Next ›</button>
          <button className="small" onClick={() => { loadSw(); loadRows() }}>⟳</button>
        </span>
      </div>
      {listErr && <div style={{ color: '#991B1B', fontSize: 13, fontWeight: 600, marginBottom: 8 }}>⚠ {listErr}</div>}
      <div style={{ border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'auto', background: 'var(--bg-primary)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1000 }}>
          <thead><tr>{['When', 'Result', 'Mail', 'About', 'To', 'Subject', 'By'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={7} style={{ ...td, color: 'var(--text-tertiary)' }}>Loading…</td></tr>
              : rows.length === 0 ? <tr><td colSpan={7} style={{ ...td, color: 'var(--text-tertiary)', textAlign: 'center', padding: 30 }}>No mail in the log{q || status || kind || from || to ? ' for these filters' : ' yet'}.</td></tr>
              : rows.map(r => <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => openRow(r.id)}>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>{when(r.sent_at)}</td>
                <td style={td}><span style={{ fontWeight: 800, color: r.status === 'SENT' ? '#15803D' : '#B91C1C' }}>{r.status}</span>{r.error && <div style={{ fontSize: 11, color: '#B91C1C', maxWidth: 260 }}>{r.error}</div>}</td>
                <td style={td}>{r.kind}</td>
                <td style={td}>{r.record || '-'}{r.party ? <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{r.party}</div> : null}</td>
                <td style={{ ...td, maxWidth: 220, wordBreak: 'break-all' }}>{r.to_addresses || '-'}</td>
                <td style={td}>{r.subject}</td>
                <td style={td}>{r.sent_by || '-'}</td>
              </tr>)}
          </tbody>
        </table>
      </div>

      {open && <div className="modal-overlay" onClick={() => setOpen(null)}>
        <div className="modal" style={{ maxWidth: 680 }} onClick={e => e.stopPropagation()}>
          <div className="modal-header"><span className="modal-title">{open.subject || 'Mail'}</span><button className="small" onClick={() => setOpen(null)}>✕</button></div>
          <div style={{ fontSize: 12, display: 'grid', gridTemplateColumns: '110px 1fr', gap: '4px 10px', marginBottom: 10 }}>
            {[['When', when(open.sent_at)], ['Result', open.status], ['Mail', open.kind], ['About', open.record], ['To', open.to_addresses], ['From', open.from_address], ['By', open.sent_by], ['Provider id', open.message_id], ['Error', open.error]]
              .filter(([, v]) => v).flatMap(([k, v]) => [<div key={k + 'k'} style={{ color: 'var(--text-tertiary)' }}>{k}</div>, <div key={k + 'v'} style={{ fontWeight: 600, wordBreak: 'break-word' }}>{v}</div>])}
          </div>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: 'var(--bg-secondary)', padding: 10, borderRadius: 8, maxHeight: '50vh', overflow: 'auto', fontFamily: 'inherit' }}>{open.body || '(no text kept)'}</pre>
        </div>
      </div>}
    </div>
  )
}
