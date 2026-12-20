'use client'

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { AUTO_REFRESH_OPTIONS, resetAutoRefreshCache } from '@/components/useAutoRefresh'

interface FactorySettings {
  orderPrefix: string
  factoryName: string
  city: string
  gstNumber: string
  phone: string
  /** Sundays are non-working days for the Date Calculator and machine sheets */
  sundayHoliday: boolean
  /** Auto Split loading (lib/loading.ts) */
  elongationPct: string
  cycleTimeMin: string
  minLoadPct: string
  maxLoadPct: string
  /** machine sheet day planning (lib/workdays.ts scheduleDates): hours in a working day, hours one batch takes when the process has none set */
  hoursPerDay: string
  defaultBatchHours: string
  /** 🧹 machine cleaning hours when Machine Master leaves Cleaning hours blank */
  defaultCleaningHours: string
  /** floor sheets re-fetch by themselves every N seconds (0 = off) — components/useAutoRefresh.tsx */
  autoRefreshSec: number
}

const DEFAULTS: FactorySettings = {
  orderPrefix: 'DYG', factoryName: '', city: '', gstNumber: '', phone: '', sundayHoliday: true,
  elongationPct: '14', cycleTimeMin: '1.7', minLoadPct: '60', maxLoadPct: '80', hoursPerDay: '24', defaultBatchHours: '8', defaultCleaningHours: '4', autoRefreshSec: 30,
}

// Defined OUTSIDE the page component — a component defined inside render is a
// new component on every keystroke, so the input lost focus after each letter.
function Field({ label, value, onChange, placeholder, note }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; note?: string
}) {
  return (
    <div style={{ marginBottom: 18 }}>
      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</label>
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ width: '100%', maxWidth: 340, padding: '8px 12px', fontSize: 14,
          border: '1px solid var(--border-medium)', borderRadius: 6,
          background: 'var(--bg-primary)', color: 'var(--text-primary)' }}
      />
      {note && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4 }}>{note}</div>}
    </div>
  )
}

export default function FactorySettingsPage() {
  const [form,    setForm]    = useState<FactorySettings>(DEFAULTS)
  const [saved,   setSaved]   = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res  = await fetch('/api/setup/settings?key=factory', { cache: 'no-store' })
      const data = await res.json()
      if (data.ok && data.value) {
        const s = { ...DEFAULTS, ...data.value }
        for (const k of ['elongationPct', 'cycleTimeMin', 'minLoadPct', 'maxLoadPct', 'hoursPerDay', 'defaultBatchHours', 'defaultCleaningHours'] as const) s[k] = String(s[k] ?? DEFAULTS[k])
        s.autoRefreshSec = Number.isFinite(Number(s.autoRefreshSec)) ? Number(s.autoRefreshSec) : 30
        setForm(s)
      }
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  // First Process — Block / Unblock (own settings key, saved at once)
  const [gate, setGate] = useState<{ block: boolean; by?: string | null; at?: string | null }>({ block: true })
  const [gateSaving, setGateSaving] = useState(false)
  useEffect(() => {
    fetch('/api/setup/settings?key=firstProcessGate', { cache: 'no-store' }).then(r => r.json())
      .then(d => { if (d.ok && d.value) setGate({ block: d.value.block !== false, by: d.value.by, at: d.value.at }) }).catch(() => {})
  }, [])
  const saveGate = async (block: boolean) => {
    if (block === gate.block || gateSaving) return
    if (!block && !confirm('Unblock: batches can be sent to their first process WITHOUT a planned date (the date is added later in Date Calculator). Continue?')) return
    setGateSaving(true)
    try {
      const d = await fetch('/api/setup/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'firstProcessGate', value: { block } }) }).then(r => r.json())
      if (!d.ok) throw new Error(d.error)
      const v = await fetch('/api/setup/settings?key=firstProcessGate', { cache: 'no-store' }).then(r => r.json())
      setGate({ block, by: v?.value?.by, at: v?.value?.at })
    } catch (err) { alert(`Save failed: ${err}`) } finally { setGateSaving(false) }
  }

  // Greige Open — planned days (own settings key)
  const [goDays, setGoDays] = useState('1')
  const [goSaved, setGoSaved] = useState(false)
  useEffect(() => {
    fetch('/api/setup/settings?key=greigeOpen', { cache: 'no-store' }).then(r => r.json())
      .then(d => { if (d.ok && d.value && d.value.days !== undefined) setGoDays(String(d.value.days)) }).catch(() => {})
  }, [])
  const saveGoDays = async () => {
    const n = parseInt(goDays, 10)
    if (!isFinite(n) || n < 0 || n > 60) { alert('Days must be between 0 and 60.'); return }
    const d = await fetch('/api/setup/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'greigeOpen', value: { days: n } }) }).then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!d.ok) { alert('Save failed: ' + d.error); return }
    setGoDays(String(n)); setGoSaved(true); setTimeout(() => setGoSaved(false), 2500)
  }

  // Greige — hours of the three steps + the date "Orders without Greige lot" starts from (own settings key)
  const [gr, setGr] = useState({ lotHours: '6', erpHours: '24', sikkaHours: '24', checkFrom: '' })
  const [grSaved, setGrSaved] = useState(false)
  useEffect(() => {
    fetch('/api/setup/settings?key=greige', { cache: 'no-store' }).then(r => r.json())
      .then(d => { const v = d?.value; if (d.ok && v) setGr({ lotHours: String(v.lotHours ?? 6), erpHours: String(v.erpHours ?? 24), sikkaHours: String(v.sikkaHours ?? 24), checkFrom: v.checkFrom || '' }) }).catch(() => {})
  }, [])
  const saveGr = async () => {
    for (const [k, l] of [['lotHours', 'Lot no.'], ['erpHours', 'ERP entry'], ['sikkaHours', 'Sikka']] as const) {
      const n = parseFloat(gr[k]); if (!isFinite(n) || n <= 0 || n > 720) { alert(`${l} hours must be between 1 and 720.`); return }
    }
    const d = await fetch('/api/setup/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'greige', value: { lotHours: +gr.lotHours, erpHours: +gr.erpHours, sikkaHours: +gr.sikkaHours, checkFrom: gr.checkFrom } }) })
      .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!d.ok) { alert('Save failed: ' + d.error); return }
    setGrSaved(true); setTimeout(() => setGrSaved(false), 2500)
  }

  // Colour Store IMS — non-moving days, actual-avg window, missing-upload alert hour (own settings key)
  const [ims, setIms] = useState({ nonMovingDays: '30', actualDays: '60', minUploads: '10', alertHour: '12' })
  const [imsSaved, setImsSaved] = useState(false)
  useEffect(() => {
    fetch('/api/setup/settings?key=ims', { cache: 'no-store' }).then(r => r.json())
      .then(d => { const v = d?.value; if (d.ok && v) setIms({ nonMovingDays: String(v.nonMovingDays ?? 30), actualDays: String(v.actualDays ?? 60), minUploads: String(v.minUploads ?? 10), alertHour: String(v.alertHour ?? 12) }) }).catch(() => {})
  }, [])
  const saveIms = async () => {
    const lim = { nonMovingDays: [7, 365, 'Non-moving days'], actualDays: [14, 365, 'Actual average — days'], minUploads: [3, 100, 'Minimum uploads'], alertHour: [0, 23, 'Alert hour'] } as const
    for (const k of Object.keys(lim) as (keyof typeof lim)[]) {
      const n = parseFloat(ims[k]); const [lo, hi, l] = lim[k]
      if (!isFinite(n) || n < lo || n > hi) { alert(`${l} must be between ${lo} and ${hi}.`); return }
    }
    const d = await fetch('/api/setup/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'ims', value: { nonMovingDays: +ims.nonMovingDays, actualDays: +ims.actualDays, minUploads: +ims.minUploads, alertHour: +ims.alertHour } }) })
      .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!d.ok) { alert('Save failed: ' + d.error); return }
    setImsSaved(true); setTimeout(() => setImsSaved(false), 2500)
  }

  const handleChange = (field: keyof FactorySettings, value: string | boolean | number) => {
    setForm(prev => ({ ...prev, [field]: value }))
  }

  const handleSave = async () => {
    const clean = { ...form }
    const LABEL = { elongationPct: 'Elongation %', cycleTimeMin: 'Cycle time', minLoadPct: 'Min batch load %', maxLoadPct: 'Max batch load %', hoursPerDay: 'Working hours per day', defaultBatchHours: 'Default hours per batch', defaultCleaningHours: 'Default cleaning hours' }
    for (const [k, lo, hi] of [['elongationPct', 0, 50], ['cycleTimeMin', 0.5, 10], ['minLoadPct', 10, 100], ['maxLoadPct', 10, 100], ['hoursPerDay', 1, 24], ['defaultBatchHours', 0.5, 240], ['defaultCleaningHours', 0, 24]] as const) {
      const n = parseFloat(String(clean[k]))
      if (!isFinite(n) || n < lo || n > hi) { alert(`${LABEL[k]} must be between ${lo} and ${hi}.`); return }
    }
    if (parseFloat(clean.minLoadPct) > parseFloat(clean.maxLoadPct)) { alert('Min batch load % must not be more than Max batch load %.'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/setup/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'factory', value: clean }),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error)
      setForm(clean)
      resetAutoRefreshCache()
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      alert(`Save failed: ${err}`)
    } finally { setSaving(false) }
  }

  if (loading) return (
    <div style={{ textAlign: 'center', padding: 80, color: 'var(--text-tertiary)', fontSize: 14 }}>
      Loading settings…
    </div>
  )

  return (
    <div className="content" style={{ maxWidth: 700, margin: '0 auto', padding: '16px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>⚙ Factory Settings</div>
          <div style={{ fontSize: 13, color: 'var(--text-tertiary)', marginTop: 2 }}>Factory details used on reports and print-outs</div>
        </div>
        <Link href="/setup"><button className="small">← Setup</button></Link>
      </div>

      {saved && (
        <div style={{ background: 'var(--success-light)', color: 'var(--success)', border: '1px solid #6EE7B7',
          borderRadius: 8, padding: '10px 16px', marginBottom: 16, fontSize: 13, fontWeight: 600 }}>
          ✓ Settings saved
        </div>
      )}

      {/* First Process — planned date (Block / Unblock) */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>First Process — planned date</div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 12 }}>
          Can a batch go to its first process before the Date Calculator has planned the date of that process?
        </div>
        <div className={'ra-opt' + (gate.block ? ' on' : '')} onClick={() => saveGate(true)}>
          <div className="ra-dot" /><div><b>🔒 Block — planned date needed</b><span>No planned date of the first process → the batch can’t be sent from the First Process page.</span></div>
        </div>
        <div className={'ra-opt' + (!gate.block ? ' on' : '')} onClick={() => saveGate(false)}>
          <div className="ra-dot" /><div><b>🔓 Unblock — no date needed</b><span>A batch can be sent without a date; the date is added later in Date Calculator. Shown on the bell until it is.</span></div>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginTop: 6 }}>
          {gateSaving ? 'Saving…' : gate.by ? `Last changed by ${gate.by}${gate.at ? ' · ' + new Date(gate.at).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''} · ` : ''}
          saved at once · admin only · an order on hold can never be sent
        </div>
      </div>

      {/* Greige Open — planned days */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Greige Open — planned days</div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 12 }}>
          Planned date on the Greige Open page = the day the batch reached that page + these working days (Sundays and holidays are skipped).
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <input type="number" min={0} max={60} value={goDays} onChange={e => setGoDays(e.target.value)}
            style={{ width: 90, padding: '8px 12px', fontSize: 14, border: '1px solid var(--border-medium)', borderRadius: 6, background: 'var(--bg-primary)', color: 'var(--text-primary)' }} />
          <span style={{ fontSize: 13 }}>working day(s)</span>
          {goSaved && <span style={{ fontSize: 12, color: 'var(--success)', fontWeight: 600 }}>✓ Saved</span>}
          <button className="primary" style={{ marginLeft: 'auto' }} onClick={saveGoDays}>Save</button>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginTop: 8 }}>Admin only · batches already on the page keep their planned date</div>
      </div>

      {/* Greige — step hours + report start date */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Greige — step hours</div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 12 }}>
          Each step on the Greige Register is due this many hours after the entry. Nights count (the factory runs shifts); Sundays and Holiday Master dates don't.
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {([['lotHours', 'Lot no. allocation'], ['erpHours', 'ERP entry'], ['sikkaHours', 'Sikka on greige']] as const).map(([k, l]) => (
            <label key={k} style={{ fontSize: 12, fontWeight: 600 }}>{l}<br />
              <input type="number" min={1} max={720} value={gr[k]} onChange={e => setGr(p => ({ ...p, [k]: e.target.value }))}
                style={{ width: 90, padding: '8px 12px', fontSize: 14, border: '1px solid var(--border-medium)', borderRadius: 6, background: 'var(--bg-primary)', color: 'var(--text-primary)', marginTop: 4 }} /> h
            </label>))}
          <label style={{ fontSize: 12, fontWeight: 600 }}>Orders without Greige lot — check orders from<br />
            <input type="date" value={gr.checkFrom} onChange={e => setGr(p => ({ ...p, checkFrom: e.target.value }))}
              style={{ padding: '7px 10px', fontSize: 14, border: '1px solid var(--border-medium)', borderRadius: 6, background: 'var(--bg-primary)', color: 'var(--text-primary)', marginTop: 4 }} />
          </label>
          {grSaved && <span style={{ fontSize: 12, color: 'var(--success)', fontWeight: 600 }}>✓ Saved</span>}
          <button className="primary" style={{ marginLeft: 'auto' }} onClick={saveGr}>Save</button>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginTop: 8 }}>Admin only · orders received before the date are not listed on the report (they still take from a lot that matches)</div>
      </div>

      {/* Colour Store IMS */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Colour Store IMS</div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 12 }}>
          Worked out from the daily stock uploads only. Actual avg/day = the fall in stock over the last N days ÷ working days (shown once an item has enough upload days). Non-moving = stock has not fallen for this many days.
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {([['nonMovingDays', 'Non-moving after', 'days'], ['actualDays', 'Actual average — last', 'days'], ['minUploads', 'Minimum uploads for actual', 'uploads'], ['alertHour', '"Not uploaded" alert from', 'o\'clock']] as const).map(([k, l, u]) => (
            <label key={k} style={{ fontSize: 12, fontWeight: 600 }}>{l}<br />
              <input type="number" value={ims[k]} onChange={e => setIms(p => ({ ...p, [k]: e.target.value }))}
                style={{ width: 90, padding: '8px 12px', fontSize: 14, border: '1px solid var(--border-medium)', borderRadius: 6, background: 'var(--bg-primary)', color: 'var(--text-primary)', marginTop: 4 }} /> {u}
            </label>))}
          {imsSaved && <span style={{ fontSize: 12, color: 'var(--success)', fontWeight: 600 }}>✓ Saved</span>}
          <button className="primary" style={{ marginLeft: 'auto' }} onClick={saveIms}>Save</button>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginTop: 8 }}>Admin only · the bell reminds Inventory users when the day's stock report is not uploaded by the alert hour (Sundays and Holiday Master dates skipped)</div>
      </div>

      {/* Order Number Format */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Order Number Format</div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
          Order numbers are given by the database as{' '}
          <code style={{ background: 'var(--bg-secondary)', padding: '1px 5px', borderRadius: 4 }}>DYE{String(new Date().getFullYear()).slice(2)}-0001</code>,
          {' '}one after another and never repeated, even when two people save at the same time.
          The year part changes by itself every January.
        </div>
      </div>

      {/* Factory Info */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>Factory Information</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 24px' }}>
          <Field label="Factory Name" value={form.factoryName} onChange={v => handleChange('factoryName', v)} placeholder="e.g. ABC Dyeing Industries" />
          <Field label="City" value={form.city} onChange={v => handleChange('city', v)} placeholder="e.g. Surat" />
          <Field label="GST Number" value={form.gstNumber} onChange={v => handleChange('gstNumber', v)} placeholder="e.g. 24AAAAA0000A1Z5" />
          <Field label="Phone" value={form.phone} onChange={v => handleChange('phone', v)} placeholder="e.g. +91 98765 43210" />
        </div>
      </div>

      {/* Working days */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>Working Days</div>
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', fontSize: 13 }}>
          <input type="checkbox" checked={form.sundayHoliday !== false}
            onChange={e => handleChange('sundayHoliday', e.target.checked)} style={{ marginTop: 3 }} />
          <span>
            <strong>Sunday is a holiday</strong>
            <span style={{ display: 'block', fontSize: 12, color: 'var(--text-tertiary)', marginTop: 2 }}>
              The Date Calculator and the machine sheets skip every Sunday (plus the dates in Holiday Master).
              If the factory works some Sundays, switch this off and add the Sundays you are closed to Holiday Master.
            </span>
          </span>
        </label>
      </div>

      {/* Auto Split — machine loading */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Auto Split — Machine Loading</div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 14 }}>
          Batches are split equally so each one is between machine size × min load % and × max load %.
          Loading Std Qty (cycle time × reel speed × nozzles ÷ hot length) is shown for information.
        </div>
        <Field label="Elongation (Hot length) %" value={form.elongationPct} onChange={v => handleChange('elongationPct', v)} placeholder="14" note="Default 14 %" />
        <Field label="Cycle time (min)" value={form.cycleTimeMin} onChange={v => handleChange('cycleTimeMin', v)} placeholder="1.7" note="Default 1.7" />
        <Field label="Min batch load %" value={form.minLoadPct} onChange={v => handleChange('minLoadPct', v)} placeholder="60" note="Default 60 % of the machine size (Capacity)" />
        <Field label="Max batch load %" value={form.maxLoadPct} onChange={v => handleChange('maxLoadPct', v)} placeholder="80" note="Default 80 % of the machine size (Capacity)" />
      </div>

      {/* Machine sheet day planning */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Machine Sheet — Batches per Day</div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 14 }}>
          Plan numbers on a machine sheet fill each working day by hours: every process takes its <strong>Hours per batch</strong> from Process Master
          (blank = the default below). 24 h/day with 8 h per batch = 3 batches a day; a 4 h process fits 6.
        </div>
        <Field label="Working hours per day" value={form.hoursPerDay} onChange={v => handleChange('hoursPerDay', v)} placeholder="24" note="Default 24" />
        <Field label="Default hours per batch" value={form.defaultBatchHours} onChange={v => handleChange('defaultBatchHours', v)} placeholder="8" note="Used for processes with no Hours per batch in Process Master · default 8 (= 3 per day)" />
        <Field label="Default cleaning hours" value={form.defaultCleaningHours} onChange={v => handleChange('defaultCleaningHours', v)} placeholder="4" note="🧹 Hours a machine cleaning takes from that day's plan, when Machine Master leaves Cleaning hours blank · default 4" />
      </div>

      {/* Auto refresh */}
      <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-light)',
        borderRadius: 12, padding: '20px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Auto Refresh</div>
        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 12 }}>
          Floor sheets (Dashboard, Orders, Machine / FMS / Supervisor sheets, Faulty, FOB…) fetch fresh data by themselves while the tab is open,
          and straight away when you come back to the tab. Paused while a dialog is open or you are typing. Setup pages still use the ↻ button.
        </div>
        <select value={form.autoRefreshSec} onChange={e => handleChange('autoRefreshSec', Number(e.target.value) as any)}
          style={{ width: 240, padding: '8px 10px', fontSize: 13, border: '1px solid var(--border-medium)', borderRadius: 6, background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
          {AUTO_REFRESH_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4 }}>Default: every 30 seconds. Open tabs pick up a change within 10 minutes, or on their next page load.</div>
      </div>

      <div style={{ display: 'flex', gap: 10 }}>
        <button onClick={handleSave} disabled={saving}
          style={{ padding: '10px 24px', fontSize: 14, fontWeight: 700, border: 'none',
            borderRadius: 8, background: saving ? 'var(--bg-secondary)' : 'var(--accent)',
            color: saving ? 'var(--text-tertiary)' : '#fff', cursor: saving ? 'not-allowed' : 'pointer' }}>
          {saving ? 'Saving…' : 'Save Settings'}
        </button>
        <Link href="/setup"><button style={{ padding: '10px 20px', fontSize: 14 }}>Cancel</button></Link>
      </div>
    </div>
  )
}
