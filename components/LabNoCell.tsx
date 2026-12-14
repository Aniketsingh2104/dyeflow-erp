'use client'
// Order Sheet "Lab No." cell: is this Lab Number the APPROVED one of a Lab
// request? (only letters + digits are compared: L-1850 = L1850)
//   approved   → the number, hover shows "LR-0142 · approved 10/12/2026"
//   otherwise  → the number + amber "Lab not approved" (a warning only —
//                old orders carry Lab Nos from before the ERP)
// The list of Lab Numbers is fetched once for all cells and kept 2 minutes.
import { useEffect, useState } from 'react'
import { labNoKey } from '@/lib/labNo'

type Hit = { id: string; approved: boolean; approvedAt: string | null }
let cache: Map<string, Hit[]> | null = null, at = 0, loading: Promise<void> | null = null
const subs = new Set<() => void>()
function load() {
  if (loading || (cache && Date.now() - at < 120_000)) return
  loading = fetch('/api/lab?type=lab_numbers', { cache: 'no-store' }).then(r => r.json()).then(j => {
    if (!j?.ok) return
    const m = new Map<string, Hit[]>()
    for (const x of j.data || []) m.set(x.key, [...(m.get(x.key) || []), { id: x.id, approved: !!x.approved, approvedAt: x.approvedAt }])
    cache = m; at = Date.now(); subs.forEach(f => f())
  }).catch(() => {}).finally(() => { loading = null })
}

export default function LabNoCell({ value }: { value?: string | null }) {
  const [, tick] = useState(0)
  useEffect(() => { const f = () => tick(t => t + 1); subs.add(f); load(); return () => { subs.delete(f) } }, [])
  const v = String(value ?? '').trim()
  if (!v || v === '-') return <>-</>
  if (!cache) return <>{v}</>                       // not loaded (yet) → plain, never a false warning
  const hits = cache.get(labNoKey(v)) || []
  const ok = hits.find(h => h.approved)
  if (ok) return <span title={`${ok.id} · approved${ok.approvedAt ? ' ' + new Date(ok.approvedAt).toLocaleDateString('en-GB') : ''}`}>{v}</span>
  const why = hits.length ? `${v} is on ${hits.map(h => h.id).join(', ')} but is not the approved Lab Number` : `${v} is not an approved Lab Number in Lab`
  return <span title={why}>{v} <span style={{ display: 'inline-block', fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 8, background: '#FEF3C7', color: '#92400E', border: '1px solid #FCD34D', whiteSpace: 'nowrap' }}>Lab not approved</span></span>
}
