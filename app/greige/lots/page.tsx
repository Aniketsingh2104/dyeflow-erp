'use client'
// Greige → Lot Details. One row per lot: what orders took from it and what is
// left. An order takes from a lot only when lot no. + party + financial year
// match (lib/greigeMatch.ts); the rest are on Orders without Greige lot.
import React, { useCallback, useEffect, useState } from 'react'
import RecordGrid, { RGCol, rgBtn } from '@/components/RecordGrid'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import { usePageEdit } from '@/components/PageGuard'
import { greigeApi, greigePost, RemarkModal, fmtD } from '@/components/greige/GreigeShared'

const STATE: Record<string, [string, string]> = {
  unused: ['Not used yet', 'grey'], inuse: ['In use', 'run'], usedup: ['Used up', 'ok'], over: ['Over-used', 'bad'], recheck: ['Recheck', 'wait'],
}

export default function GreigeLotsPage() {
  const { canEdit } = usePageEdit()
  const [rows, setRows] = useState<any[]>([])
  const [setup, setSetup] = useState('')
  const [toast, setToast] = useState('')
  const [recheck, setRecheck] = useState<any>(null)
  const [pick, setPick] = useState<{ lot: any; order: any } | null>(null)
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }
  const load = useCallback(async () => {
    const r = await greigeApi({ type: 'stock' })
    if (r.ok) { setRows(r.data || []); setSetup(r.setup || '') }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())

  const post = async (body: any, ok: string) => {
    const res = await greigePost(body)
    if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return false }
    say(ok); load(); return true
  }
  const kgCol = (v: any) => v == null ? '#64748B' : v < -0.5 ? '#DC2626' : Math.abs(v) <= 0.5 ? '#047857' : '#B45309'

  const cols: RGCol[] = [
    { key: 'lot_number', label: 'Lot no.', width: 110, render: l => <b>{l.lot_number}</b> },
    { key: 'fin_year', label: 'Fin. year', width: 74 },
    { key: 'party', label: 'Party', width: 100 },
    { key: 'challan_no', label: 'Challan', width: 140 },
    { key: 'received_date', label: 'Received', width: 92, hidden: true, text: l => fmtD(l.received_date), render: l => fmtD(l.received_date) },
    { key: 'article', label: 'Article', width: 150, hidden: true },
    { key: 'blend', label: 'Blend', width: 110, hidden: true },
    { key: 'taka', label: 'Taka', width: 60, num: true },
    { key: 'kg', label: 'Kg', width: 78, num: true, render: l => l.kg ?? <span className="ord-nil">—</span> },
    { key: 'qty', label: 'Mtr', width: 78, num: true, hidden: true, render: l => l.qty ?? <span className="ord-nil">—</span> },
    { key: 'used', label: 'Used by orders', width: 300, text: l => (l.used_orders || []).map((o: any) => o.order_number).join(' '),
      render: l => !(l.used_orders || []).length ? <span className="ord-nil">—</span> : <div>
        <span>{l.used_taka} taka · {l.used_kg} kg</span>
        <div className="ord-tiny" style={{ whiteSpace: 'normal' }}>{(l.used_orders as any[]).map((o, i) => <span key={o.id}>{i ? ' · ' : ''}{o.order_number} ({o.kg}){o.part ? ` part ${o.part}` : ''}
          {o.choices?.length > 1 && <a style={{ color: o.picked ? '#047857' : '#B45309', fontWeight: 700, cursor: 'pointer', marginLeft: 3 }}
            title={o.picked ? 'Year picked by hand — click to change' : `${o.choices.length} years have lot ${l.lot_key || l.lot_number} — the newest is used. Click to pick.`}
            onClick={() => setPick({ lot: l, order: o })}>{o.picked ? '✓ picked' : `⚠ ${o.choices.length} lots`}</a>}</span>)}</div>
      </div> },
    { key: 'pending', label: 'Pending', width: 120, text: l => String(l.pending_kg ?? l.pending_taka ?? ''),
      render: l => <div><b style={{ color: kgCol(l.pending_kg ?? l.pending_taka) }}>{l.pending_kg != null ? `${l.pending_kg} kg` : '—'}</b>
        {l.pending_taka != null && <div className="ord-tiny">{l.pending_taka} taka{l.pending_mtr != null ? ` · ${l.pending_mtr} m` : ''}</div>}</div> },
    { key: 'state', label: 'Status', width: 140, text: l => STATE[l.state]?.[0] || '',
      render: l => <div><span className={'spl-stg ' + (STATE[l.state]?.[1] || 'grey')}>{STATE[l.state]?.[0] || l.state}</span>
        {l.state === 'recheck' && l.notes && <div className="ord-tiny">{l.notes}</div>}</div> },
    { key: 'act', label: '', width: 110, noFilter: true, text: () => '',
      render: l => !canEdit ? null : l.state === 'recheck'
        ? <button className="edit-only" style={rgBtn('green')} onClick={() => confirm(`Lot ${l.lot_number}: recheck resolved?`) && post({ action: 'update_lot', id: l.id, status: 'active', notes: 'Recheck resolved' }, `Lot ${l.lot_number} back in use`)}>✓ Resolved</button>
        : <button className="edit-only" style={rgBtn('red')} onClick={() => setRecheck(l)}>Recheck</button> },
  ]
  const years = [...new Set(rows.map(r => r.fin_year).filter(Boolean))].sort().reverse()
  const n = (s: string) => rows.filter(r => r.state === s).length
  return (
    <>
      {setup && <div style={{ margin: '10px 20px 0', background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600 }}>{setup}</div>}
      <RecordGrid code="L" color="#7C5C2E" title="Lot Details"
        subtitle="Stock left on each Greige lot — an order takes from a lot only when lot no. + party + financial year match"
        kpis={[{ label: 'Lots', value: rows.length }, { label: 'In use', value: n('inuse') + n('unused') }, { label: 'Used up', value: n('usedup') },
          { label: 'Over-used', value: n('over'), color: n('over') ? '#B91C1C' : undefined }, { label: 'Recheck', value: n('recheck'), color: n('recheck') ? '#B45309' : undefined }]}
        tabs={[
          { key: 'inuse', label: 'In use', match: l => l.state === 'inuse' || l.state === 'unused' },
          { key: 'usedup', label: 'Used up', match: l => l.state === 'usedup' },
          { key: 'over', label: 'Over-used', match: l => l.state === 'over', dot: n('over') > 0 },
          { key: 'recheck', label: 'Recheck', match: l => l.state === 'recheck' },
          { key: 'all', label: 'All', match: () => true },
        ]}
        defaultTab="inuse" rows={rows} columns={cols} idOf={l => l.id} prefPage="greige-lots" noun="lot"
        processOf={l => l.fin_year || ''} processNames={Object.fromEntries(years.map(y => [y, y]))} pickLabel="Year"
        searchPlaceholder="Search lot, party, challan, order…"
        searchFields={l => [l.lot_number, l.party, l.challan_no, l.article, ...(l.used_orders || []).map((o: any) => o.order_number)]}
        onRefresh={load} toast={toast} emptyText="No Greige lots yet — they are added on the Greige Register."
        legend="Pending = lot kg − kg of matching orders (a cancelled order takes nothing) · ⚠ 2 lots = two financial years have this lot no.; the newest is used until you pick"
      />
      {recheck && <RemarkModal title={`Recheck lot ${recheck.lot_number}`} info={`${recheck.party} · ${recheck.challan_no} · ${recheck.fin_year}`}
        label="What needs checking?" okText="Mark for recheck" note="The lot shows on Greige → Greige Recheck until it is resolved."
        onClose={() => setRecheck(null)} onSave={r => post({ action: 'update_lot', id: recheck.id, status: 'recheck', notes: r }, `Lot ${recheck.lot_number} marked for recheck`)} />}
      {pick && <PickYear lot={pick.lot} order={pick.order} onClose={() => setPick(null)}
        onSave={y => post({ action: 'pick_year', order_id: pick.order.id, year: y }, `${pick.order.order_number}: lot year ${y || 'newest'}`)} />}
    </>
  )
}

function PickYear({ lot, order, onSave, onClose }: { lot: any; order: any; onSave: (year: string | null) => Promise<boolean>; onClose: () => void }) {
  const [year, setYear] = useState<string>(order.picked ? lot.fin_year : '')
  const [saving, setSaving] = useState(false)
  return (
    <div className="modal-overlay" onClick={() => !saving && onClose()}>
      <div className="modal" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><span className="modal-title">Which lot {lot.lot_key || lot.lot_number} did {order.order_number} use?</span><button className="small" onClick={onClose}>✕</button></div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>Lot numbers start again every April, so more than one year has this number for this party.</div>
        <label style={{ display: 'flex', gap: 8, padding: '6px 0', cursor: 'pointer' }}><input type="radio" checked={year === ''} onChange={() => setYear('')} />Newest received on or before the order (automatic)</label>
        {(order.choices || []).map((c: any) => (
          <label key={c.fin_year} style={{ display: 'flex', gap: 8, padding: '6px 0', cursor: 'pointer' }}>
            <input type="radio" checked={year === c.fin_year} onChange={() => setYear(c.fin_year)} />
            <span><b>{c.fin_year}</b> · challan {c.challan_no || '-'} · received {fmtD(c.received_date)}</span>
          </label>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button className="primary" disabled={saving} onClick={async () => { setSaving(true); try { if (await onSave(year || null)) onClose() } finally { setSaving(false) } }}>{saving ? 'Saving…' : 'Save'}</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}
