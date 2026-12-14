'use client'
// Lab dip cards (E7): one printable label per request — request no, party,
// quality, shade, Lab No, chart no — with a QR code. The QR opens the parcel's
// "Received" page while the lab dip is on its way, else the request itself.
// A4, 8 cards a page. Opened from Lab Submitted (🖨 Cards) or a request's panel.
import { useEffect, useState } from 'react'

const dmy = (v: any) => v ? new Date(v).toLocaleDateString('en-GB') : ''

export default function LabCardsPage() {
  const [cards, setCards] = useState<any[] | null>(null)
  const [svgs, setSvgs] = useState<Record<string, string>>({})
  const [err, setErr] = useState('')
  useEffect(() => {
    const ids = new URLSearchParams(window.location.search).get('ids') || ''
    fetch(`/api/lab?type=cards&ids=${encodeURIComponent(ids)}`, { cache: 'no-store' }).then(r => r.json()).then(async j => {
      if (!j.ok) { setErr(j.error || 'Could not load'); return }
      setCards(j.cards)
      try {
        const QR = (await import('qrcode')).default
        const out: Record<string, string> = {}
        for (const c of j.cards) out[c.id] = await QR.toString(c.qr, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' })
        setSvgs(out)
      } catch { setErr('QR codes could not be made — the "qrcode" package is missing (npm install qrcode).') }
    }).catch(() => setErr('Network error'))
  }, [])
  if (!cards) return <div style={{ padding: 30 }}>{err ? `⚠ ${err}` : 'Loading…'}</div>
  return (
    <div className="content lab-cards-page" style={{ padding: 16 }}>
      <div className="no-print" style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
        <b style={{ fontSize: 16 }}>🖨 Lab dip cards ({cards.length})</b>
        {err && <span style={{ color: '#B91C1C', fontSize: 12 }}>⚠ {err}</span>}
        <button className="small primary" style={{ marginLeft: 'auto' }} onClick={() => window.print()}>Print</button>
      </div>
      <div className="lab-cards">
        {cards.map(c => (
          <div key={c.id} className="lab-card">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 9, letterSpacing: '0.08em', color: '#6B7280', fontWeight: 700 }}>GINZA · LAB DIP</div>
              <div style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.1 }}>{c.id}</div>
              <div style={{ fontSize: 12, fontWeight: 700, marginTop: 3 }}>{c.party}</div>
              <div style={{ fontSize: 11 }}>{[c.unit, c.quality].filter(Boolean).join(' · ')}</div>
              <div style={{ fontSize: 13, fontWeight: 800, marginTop: 3 }}>{c.shade}</div>
              <div style={{ fontSize: 11, marginTop: 3 }}>Lab No: <b>{c.labNo || '—'}</b>{c.approved ? ' ✓' : ''}{c.chart ? <> · Chart <b>{c.chart}</b></> : null}</div>
              <div style={{ fontSize: 10, color: '#4B5563' }}>{[c.light, c.fastness, c.yarn].filter(Boolean).join(' · ')}</div>
              <div style={{ fontSize: 10, color: '#4B5563' }}>{[c.person, c.branch].filter(Boolean).join(' · ')} · {dmy(c.date)}</div>
            </div>
            <div style={{ width: 96, textAlign: 'center', flex: '0 0 auto' }}>
              <div style={{ width: 96, height: 96 }} dangerouslySetInnerHTML={{ __html: svgs[c.id] || '' }} />
              <div style={{ fontSize: 8, color: '#6B7280', marginTop: 2 }}>{c.qrIs === 'received' ? 'Scan when received' : 'Scan to open'}</div>
            </div>
          </div>
        ))}
      </div>
      <style>{`
        .lab-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 10px; }
        .lab-card { display: flex; gap: 10px; border: 1px dashed #9CA3AF; border-radius: 6px; padding: 10px; background: #fff; color: #111827; }
        .lab-card svg { width: 96px; height: 96px; display: block; }
        @media print {
          @page { size: A4 portrait; margin: 8mm; }
          nav, .mobile-nav, .no-print { display: none !important; }
          .lab-cards-page { padding: 0 !important; }
          .lab-cards { grid-template-columns: 1fr 1fr; gap: 4mm; }
          .lab-card { height: 64mm; box-sizing: border-box; break-inside: avoid; }
        }`}</style>
    </div>
  )
}
