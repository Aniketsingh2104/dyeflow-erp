'use client'
// "Changes" on an order (Orders page): what was changed after the order was
// made — old → new, by the unit (accepted by …) or the office. (lib/orderChanges.ts)
import { useEffect, useState } from 'react'

const when = (iso: string) => {
  const d = new Date(iso); if (isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const show = (v: any, field: string) => (v === null || v === undefined || String(v).trim() === '' ? '(empty)'
  : field === 'delivery' && /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10).split('-').reverse().join('/') : String(v))

export default function OrderChangesBox({ orderNumber }: { orderNumber?: string | null }) {
  const [list, setList] = useState<any[] | null>(null)
  useEffect(() => {
    if (!orderNumber) return
    let live = true
    fetch(`/api/orders?changes=${encodeURIComponent(orderNumber)}`, { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (live) setList(j.ok ? j.data || [] : []) }).catch(() => { if (live) setList([]) })
    return () => { live = false }
  }, [orderNumber])
  if (!orderNumber || !list) return null
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', marginBottom: 6 }}>
        Changes after the order was made {list.length ? `(${list.length})` : ''}
      </div>
      {list.length === 0 ? <div style={{ fontSize: 12.5, color: 'var(--text-tertiary)' }}>Nothing was changed.</div> : (
        <div style={{ maxHeight: 220, overflow: 'auto', border: '1px solid var(--border-light)', borderRadius: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <tbody>{list.map((c: any) => (
              <tr key={c.id} style={{ borderBottom: '1px solid var(--border-light)' }}>
                <td style={{ padding: '6px 8px', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{when(c.created_at)}</td>
                <td style={{ padding: '6px 8px', fontWeight: 600 }}>{(c.label === 'Customer' ? 'Sub Party' : c.label) || c.field}</td>
                <td style={{ padding: '6px 8px' }}><span style={{ color: '#991B1B', textDecoration: 'line-through' }}>{show(c.old_value, c.field)}</span> → <b style={{ color: '#065F46' }}>{show(c.new_value, c.field)}</b></td>
                <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{c.source === 'unit' ? 'Unit' : 'Office'} · {c.changed_by || '—'}{c.approved_by ? ` · accepted by ${c.approved_by}` : ''}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}
