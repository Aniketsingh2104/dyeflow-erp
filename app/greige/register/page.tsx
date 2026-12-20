'use client'
// Greige → Greige Register. Every greige entry and its three steps:
//   Lot no. allocation · ERP entry · Sikka on greige — each due a number of
//   hours after the entry (Factory Settings → Greige; Sundays / holidays not counted).
import React, { useCallback, useEffect, useRef, useState } from 'react'
import RecordGrid, { RGCol, rgBtn } from '@/components/RecordGrid'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import { usePageEdit } from '@/components/PageGuard'
import { getActiveUserRecord, isAdminUser } from '@/lib/permissions'
import { greigeApi, greigePost, StepCell, EntryForm, LotsModal, fmtDT, fmtD } from '@/components/greige/GreigeShared'

export default function GreigeRegisterPage() {
  const { canEdit } = usePageEdit()
  const [isAdmin, setIsAdmin] = useState(false)
  const [entries, setEntries] = useState<any[]>([])
  const [hours, setHours] = useState({ lot: 6, erp: 24, sikka: 24 })
  const [setup, setSetup] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [tab, setTab] = useState('all')
  const first = useRef(true)
  const [form, setForm] = useState<{ entry: any | null } | null>(null)
  const [lotsOf, setLotsOf] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }

  useEffect(() => { setIsAdmin(isAdminUser(getActiveUserRecord())) }, [])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(t) }, [])
  const load = useCallback(async () => {
    const r = await greigeApi()
    if (!r.ok) return
    setEntries(r.data || []); if (r.hours) setHours(r.hours); setSetup(r.setup || '')
    if (first.current) { first.current = false; if ((r.data || []).some((e: any) => !e.lot_done_at)) setTab('lot') }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())

  const post = async (body: any, ok: string) => {
    setBusy(true)
    try {
      const res = await greigePost(body)
      if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return }
      say(ok); load()
    } finally { setBusy(false) }
  }
  const late = (e: any) => [['lot', e.lot_done_at], ['erp', e.erp_done_at], ['sikka', e.sikka_done_at]].some(([k, d]) => !d && e[k + '_due'] && new Date(e[k + '_due']).getTime() < now)
  const lotText = (e: any) => (e.lots || []).map((l: any) => l.lot_number).join(', ')

  const cols: RGCol[] = [
    { key: 'created_at', label: 'Entered', width: 104, text: e => fmtDT(e.created_at),
      render: e => <div><span style={{ fontSize: 11.5 }}>{fmtDT(e.created_at)}</span>
        {String(e.received_date || '').slice(0, 10) !== String(e.created_at || '').slice(0, 10) && <div className="ord-tiny">recd {fmtD(e.received_date)}</div>}</div> },
    { key: 'challan_no', label: 'Challan', width: 140, render: e => <b style={{ color: 'var(--accent)' }}>{e.challan_no || '-'}</b> },
    { key: 'party', label: 'Party', width: 110 },
    { key: 'no_of_taka', label: 'Taka', width: 64, num: true },
    { key: 'kg', label: 'Kg', width: 80, num: true, render: e => e.kg ?? <span className="ord-nil">—</span> },
    { key: 'qty', label: 'Mtr', width: 80, num: true, render: e => e.qty ?? <span className="ord-nil">—</span> },
    { key: 'lots', label: 'Lot no.', width: 130, text: e => `${lotText(e)} ${e.fin_year || ''}`,
      render: e => lotText(e) ? <div><b>{lotText(e)}</b><div className="ord-tiny">FY {e.fin_year || '-'}</div></div> : <span className="ord-nil">—</span> },
    { key: 'lot_step', label: `Lot allocation · ${hours.lot}h`, width: 150, text: e => e.lot_done_at ? 'done' : 'pending',
      render: e => <StepCell doneAt={e.lot_done_at} doneBy={e.lot_done_by} due={e.lot_due} now={now} /> },
    { key: 'erp_step', label: `ERP entry · ${hours.erp}h`, width: 150, text: e => e.erp_done_at ? 'done' : 'pending',
      render: e => <StepCell doneAt={e.erp_done_at} doneBy={e.erp_done_by} due={e.erp_due} now={now} /> },
    { key: 'sikka_step', label: `Sikka · ${hours.sikka}h`, width: 150, text: e => e.sikka_done_at ? 'done' : 'pending',
      render: e => <StepCell doneAt={e.sikka_done_at} doneBy={e.sikka_done_by} due={e.sikka_due} now={now} /> },
    { key: 'article', label: 'Article', width: 150, hidden: true },
    { key: 'blend', label: 'Blend', width: 120, hidden: true },
    { key: 'fin_year', label: 'Fin. year', width: 80, hidden: true },
    { key: 'received_date', label: 'Received date', width: 100, hidden: true, text: e => fmtD(e.received_date), render: e => fmtD(e.received_date) },
    { key: 'linked_order_no', label: 'Linked order', width: 110, hidden: true, render: e => e.linked_order_no || <span className="ord-nil">—</span> },
    { key: 'notes', label: 'Notes', width: 160, hidden: true, render: e => e.notes || <span className="ord-nil">—</span> },
    { key: 'created_by', label: 'Entered by', width: 100, hidden: true, render: e => e.created_by || <span className="ord-nil">—</span> },
    { key: 'actions', label: 'Actions', width: 270, noFilter: true, text: () => '',
      render: e => {
        const all = e.lot_done_at && e.erp_done_at && e.sikka_done_at
        return <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          {all && <span className="spl-stg ok">All done</span>}
          {canEdit && <>
            <button className="edit-only" style={rgBtn((e.lots || []).length ? 'grey' : 'green')} disabled={busy} onClick={() => setLotsOf(e)}>{(e.lots || []).length ? '✎ Lots' : '+ Add lot'}</button>
            {!e.erp_done_at && <button className="edit-only" style={rgBtn('grey')} disabled={busy} onClick={() => post({ action: 'mark_step', id: e.id, step: 'erp' }, `✓ ERP entry done — ${e.challan_no}`)}>ERP ✓</button>}
            {!e.sikka_done_at && <button className="edit-only" style={rgBtn('grey')} disabled={busy} onClick={() => post({ action: 'mark_step', id: e.id, step: 'sikka' }, `✓ Sikka done — ${e.challan_no}`)}>Sikka ✓</button>}
            <button className="edit-only" style={rgBtn('grey')} disabled={busy} onClick={() => setForm({ entry: e })}>✎ Edit</button>
          </>}
          {isAdmin && e.erp_done_at && <button style={rgBtn('grey')} disabled={busy} title="Admin: take ERP entry back"
            onClick={() => confirm(`Take back ERP entry done on ${e.challan_no}?`) && post({ action: 'undo_step', id: e.id, step: 'erp' }, 'ERP entry taken back')}>↩ ERP</button>}
          {isAdmin && e.sikka_done_at && <button style={rgBtn('grey')} disabled={busy} title="Admin: take Sikka back"
            onClick={() => confirm(`Take back Sikka done on ${e.challan_no}?`) && post({ action: 'undo_step', id: e.id, step: 'sikka' }, 'Sikka taken back')}>↩ Sikka</button>}
          {isAdmin && <button style={rgBtn('red')} disabled={busy} title="Admin: delete (only while no order uses its lots)"
            onClick={() => confirm(`Delete entry ${e.challan_no} (${e.party}) and its lots?`) && post({ action: 'delete_entry', id: e.id }, `Entry ${e.challan_no} deleted`)}>🗑</button>}
        </div>
      } },
  ]

  const lotP = entries.filter(e => !e.lot_done_at).length, erpP = entries.filter(e => !e.erp_done_at).length
  const skP = entries.filter(e => !e.sikka_done_at).length, nLate = entries.filter(late).length
  return (
    <>
      {setup && <div style={{ margin: '10px 20px 0', background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600 }}>{setup}</div>}
      <RecordGrid code="G" color="#7C5C2E" title="Greige Register"
        subtitle={`Lot no. within ${hours.lot} h · ERP entry ${hours.erp} h · Sikka ${hours.sikka} h — from the entry, Sundays and holidays not counted`}
        kpis={[{ label: 'Lot pending', value: lotP, color: lotP ? '#B45309' : undefined }, { label: 'ERP pending', value: erpP }, { label: 'Sikka pending', value: skP },
          { label: 'Late', value: nLate, color: nLate ? '#B91C1C' : undefined }, { label: 'Entries', value: entries.length }]}
        headerRight={canEdit ? <button className="primary edit-only" onClick={() => setForm({ entry: null })}>+ New entry</button> : undefined}
        tabs={[
          { key: 'lot', label: 'Lot pending', match: e => !e.lot_done_at, dot: entries.some(e => !e.lot_done_at && late(e)) },
          { key: 'erp', label: 'ERP pending', match: e => !e.erp_done_at },
          { key: 'sikka', label: 'Sikka pending', match: e => !e.sikka_done_at },
          { key: 'done', label: 'All done', match: e => !!(e.lot_done_at && e.erp_done_at && e.sikka_done_at) },
          { key: 'all', label: 'All', match: () => true },
        ]}
        defaultTab="all" tab={tab} onTab={setTab}
        rows={entries} columns={cols} idOf={e => e.id} prefPage="greige-register" noun="entry"
        searchPlaceholder="Search challan, party, lot, article…"
        searchFields={e => [e.challan_no, e.party, lotText(e), e.article, e.blend, e.linked_order_no, e.fin_year]}
        onRefresh={load} toast={toast} emptyText="No Greige entries yet — + New entry."
        legend="A lot number is used once per financial year (1 April – 31 March) · ERP / Sikka done times are the server's · admin can take a step back or delete an entry no order uses"
      />
      {form && <EntryForm entry={form.entry} hours={hours} onClose={() => setForm(null)} onSaved={() => { setForm(null); say(form.entry ? '✓ Entry saved' : '✓ Entry saved — add its lot no. now'); load() }} />}
      {lotsOf && <LotsModal entry={lotsOf} onClose={() => setLotsOf(null)} onSaved={() => { setLotsOf(null); say('✓ Lots saved'); load() }} />}
    </>
  )
}
