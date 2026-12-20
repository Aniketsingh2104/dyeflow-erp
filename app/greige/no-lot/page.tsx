'use client'
// Greige → Orders without Greige lot. Open orders (received from the start
// date in Factory Settings → Greige) whose lot no. did not match a Greige lot
// on lot number + party + financial year — so nothing was taken from Greige.
// Close by hand with a remark; if the lot is entered later and matches, the
// row leaves Open by itself (or moves to "Matched later" when it was closed).
import React, { useCallback, useEffect, useState } from 'react'
import RecordGrid, { RGCol, rgBtn } from '@/components/RecordGrid'
import { useAutoRefresh } from '@/components/useAutoRefresh'
import { usePageEdit } from '@/components/PageGuard'
import { getActiveUserRecord, isAdminUser } from '@/lib/permissions'
import { greigeApi, greigePost, RemarkModal, fmtD, fmtDT } from '@/components/greige/GreigeShared'

export default function GreigeNoLotPage() {
  const { canEdit } = usePageEdit()
  const [isAdmin, setIsAdmin] = useState(false)
  const [rows, setRows] = useState<any[]>([])
  const [from, setFrom] = useState('')
  const [setup, setSetup] = useState('')
  const [toast, setToast] = useState('')
  const [closing, setClosing] = useState<any>(null)
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000) }
  useEffect(() => { setIsAdmin(isAdminUser(getActiveUserRecord())) }, [])
  const load = useCallback(async () => {
    const r = await greigeApi({ type: 'report' })
    if (r.ok) { setRows(r.data || []); setFrom(r.checkFrom || ''); setSetup(r.setup || '') }
  }, [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load())
  const post = async (body: any, ok: string) => {
    const res = await greigePost(body)
    if (!res.ok) { alert('Not saved: ' + (res.error || 'unknown error')); return false }
    say(ok); load(); return true
  }

  const cols: RGCol[] = [
    { key: 'order_number', label: 'Order', width: 112, render: r => <b style={{ color: 'var(--accent)' }}>{r.order_number}</b> },
    { key: 'order_date', label: 'Order date', width: 92, text: r => fmtD(r.order_date), render: r => fmtD(r.order_date) },
    { key: 'party', label: 'Party', width: 90 },
    { key: 'sub_party', label: 'Sub party', width: 140, hidden: true },
    { key: 'article', label: 'Article', width: 170 },
    { key: 'color', label: 'Colour', width: 120, render: r => <b>{r.color || '-'}</b> },
    { key: 'lot_no', label: 'Lot no. on order', width: 130, render: r => r.lot_no || <span className="ord-nil">—</span> },
    { key: 'challan_no', label: 'Challan', width: 130, hidden: true },
    { key: 'qty_kg', label: 'Kg', width: 70, num: true },
    { key: 'no_of_taka', label: 'Taka', width: 60, num: true },
    { key: 'supervisor', label: 'Supervisor', width: 100 },
    { key: 'reason', label: 'Reason', width: 270, text: r => `${r.reason_text} ${r.detail}`,
      render: r => r.tab === 'matched'
        ? <div><span className="spl-stg ok">Matched later</span><div className="ord-tiny">lot {r.matched_lot}</div></div>
        : <div><span className="spl-stg bad">{r.reason_text}</span>{r.detail && <div className="ord-tiny" style={{ whiteSpace: 'normal' }}>{r.detail}</div>}</div> },
    { key: 'closed', label: 'Closed', width: 190, text: r => `${r.closed_by || ''} ${r.close_remark || ''}`,
      render: r => r.closed_at ? <div><span style={{ fontSize: 11.5 }}>{r.close_remark}</span><div className="ord-tiny">{r.closed_by} · {fmtDT(r.closed_at)}</div></div> : <span className="ord-nil">—</span> },
    { key: 'act', label: '', width: 96, noFilter: true, text: () => '',
      render: r => r.tab === 'open'
        ? (canEdit ? <button className="edit-only" style={rgBtn('grey')} onClick={() => setClosing(r)}>Close…</button> : null)
        : (isAdmin && r.tab === 'closed' ? <button style={rgBtn('grey')} title="Admin: put it back on Open"
            onClick={() => confirm(`Open ${r.order_number} again?`) && post({ action: 'report_reopen', order_id: r.order_id }, `${r.order_number} is open again`)}>↩ Open</button> : null) },
  ]
  const n = (t: string) => rows.filter(r => r.tab === t).length
  return (
    <>
      {setup && <div style={{ margin: '10px 20px 0', background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 8, padding: '8px 12px', fontSize: 12, fontWeight: 600 }}>{setup}</div>}
      <RecordGrid code="!" color="#B45309" title="Orders without Greige lot"
        subtitle="Orders whose lot no. + party + financial year match no Greige lot — nothing is taken from Greige for them"
        kpis={[{ label: 'Open', value: n('open'), color: n('open') ? '#B91C1C' : undefined }, { label: 'Closed by hand', value: n('closed') }, { label: 'Matched later', value: n('matched') }]}
        headerRight={<span className="ord-meta">checking orders received from <b>{from ? fmtD(from) : 'the start'}</b> (Factory Settings → Greige)</span>}
        tabs={[
          { key: 'open', label: 'Open', match: r => r.tab === 'open', dot: n('open') > 0 },
          { key: 'closed', label: 'Closed by hand', match: r => r.tab === 'closed' },
          { key: 'matched', label: 'Matched later', match: r => r.tab === 'matched' },
        ]}
        defaultTab="open" rows={rows} columns={cols} idOf={r => r.order_id} prefPage="greige-nolot" noun="order"
        searchPlaceholder="Search order, party, lot, article…"
        searchFields={r => [r.order_number, r.party, r.sub_party, r.lot_no, r.article, r.color, r.supervisor, r.reason_text]}
        onRefresh={load} toast={toast} emptyText="✓ Every order matches a Greige lot."
        legend="Lot not in Greige · Party differs (Greige lot is another party) · Lot received later (after the order) · No lot no. on order — a row closed by hand moves to Matched later when its lot is entered"
      />
      {closing && <RemarkModal title={`Close — ${closing.order_number}`} info={`${closing.party} · ${closing.color || ''} · lot ${closing.lot_no || '-'} · ${closing.reason_text}`}
        label="Why is it closed?" okText="Close" note="It moves to Closed by hand. If the lot is entered in Greige later and matches, the order still takes from it."
        onClose={() => setClosing(null)} onSave={rm => post({ action: 'report_close', order_id: closing.order_id, remark: rm }, `${closing.order_number} closed`)} />}
    </>
  )
}
