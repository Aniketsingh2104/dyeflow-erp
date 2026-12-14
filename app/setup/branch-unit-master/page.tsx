'use client'
// Setup → Branch & Unit Master — used by Lab → Indent:
//   Branches:     name, address, remarks + the branch's people (name,
//                 designation, mobile, email). One person = one branch, so
//                 picking the person on an indent fills the branch.
//   Units:        the Unit list of the indent.
//   Designations: the only designations a person can have.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePageEdit } from '@/components/PageGuard'

const post = (body: any) => fetch('/api/lab-masters', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(r => r.json()).catch(() => ({ ok: false, error: 'Network error' }))

type Tab = 'branches' | 'units' | 'designations'
const BLANK_P = { id: '', branch_id: '', name: '', designation: '', mobile: '', email: '', is_active: true }
const BLANK_B = { id: '', name: '', address: '', remarks: '', is_active: true }
// one popup for a Unit or a Designation
type Simple = { kind: 'unit' | 'designation'; id: string; name: string; is_active: boolean; head_name?: string; head_email?: string }

export default function BranchUnitMasterPage() {
  const { canEdit } = usePageEdit()
  const [tab, setTab] = useState<Tab>('branches')
  const [units, setUnits] = useState<any[]>([])
  const [branches, setBranches] = useState<any[]>([])
  const [members, setMembers] = useState<any[]>([])
  const [designations, setDesignations] = useState<any[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [sel, setSel] = useState('')                 // selected branch id
  const [search, setSearch] = useState('')
  const [person, setPerson] = useState<typeof BLANK_P | null>(null)
  const [branch, setBranch] = useState<typeof BLANK_B | null>(null)
  const [simple, setSimple] = useState<Simple | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const showToast = (m: string) => { setToast(m); setTimeout(() => setToast(''), 2500) }

  const load = useCallback(async () => {
    const r = await fetch('/api/lab-masters', { cache: 'no-store' }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    setLoading(false)
    if (!r.ok) { setError(r.error || 'Could not load'); return }
    setError(''); setUnits(r.units || []); setBranches(r.branches || []); setMembers(r.members || []); setDesignations(r.designations || [])
    setSel(s => s && (r.branches || []).some((b: any) => b.id === s) ? s : (r.branches?.[0]?.id || ''))
  }, [])
  useEffect(() => { load() }, [load])

  const run = async (body: any, ok?: string) => {
    setBusy(true)
    try {
      const r = await post(body)
      if (!r.ok) { alert(r.error || 'Failed'); return false }
      if (ok) showToast(ok)
      await load(); return true
    } finally { setBusy(false) }
  }

  const countBy = useMemo(() => {
    const m: Record<string, number> = {}
    for (const p of members) m[p.branch_id] = (m[p.branch_id] || 0) + 1
    return m
  }, [members])
  const desigCount = useMemo(() => {
    const m: Record<string, number> = {}
    for (const p of members) if (p.designation) m[p.designation.toLowerCase()] = (m[p.designation.toLowerCase()] || 0) + 1
    return m
  }, [members])
  const q = search.trim().toLowerCase()
  const shown = q
    ? members.filter(p => [p.name, p.designation, p.mobile, p.email, p.branch_name].some(v => String(v || '').toLowerCase().includes(q)))
    : members.filter(p => p.branch_id === sel)
  const selBranch = branches.find(b => b.id === sel)

  if (loading) return <div className="content" style={{ textAlign: 'center', padding: 60, color: 'var(--text-tertiary)' }}>Loading…</div>

  const card: React.CSSProperties = { background: 'var(--bg-primary)', border: '1px solid var(--border-light)', borderRadius: 10, overflow: 'hidden' }
  const head: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid var(--border-light)', flexWrap: 'wrap' }
  const th: React.CSSProperties = { textAlign: 'left', padding: '8px 12px', fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase' }

  // Units / Designations list
  const SimpleList = ({ kind, rows }: { kind: 'unit' | 'designation'; rows: any[] }) => (
    <div style={{ ...card, maxWidth: 560 }}>
      <div style={head}>
        <strong style={{ flex: 1, fontSize: 13 }}>{kind === 'unit' ? 'Units' : 'Designations'}</strong>
        {canEdit && <button className="small primary" onClick={() => setSimple({ kind, id: '', name: '', is_active: true, head_name: '', head_email: '' })}>+ {kind === 'unit' ? 'Unit' : 'Designation'}</button>}
      </div>
      {rows.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 13 }}>
        {kind === 'unit' ? 'No units yet.' : 'No designations yet — add e.g. Sales Manager, Merchandiser, Branch Head.'}</div>}
      {rows.map(u => (
        <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderTop: '1px solid var(--border-light)', fontSize: 13, opacity: u.is_active === false ? 0.5 : 1 }}>
          <span style={{ flex: 1, fontWeight: 600 }}>{u.name}{u.is_active === false ? ' (off)' : ''}</span>
          {kind === 'designation' && <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{desigCount[u.name.toLowerCase()] || 0} people</span>}
          {kind === 'unit' && <span style={{ fontSize: 11, color: u.head_email ? 'var(--text-secondary)' : 'var(--text-tertiary)' }} title="Unit head: gets the Lab approve / reject mails and the morning summary">
            {u.head_email ? `Head: ${u.head_name || ''} ${u.head_email}`.trim() : 'no unit head email'}</span>}
          {canEdit && <>
            <button className="xs" onClick={() => setSimple({ kind, id: u.id, name: u.name, is_active: u.is_active !== false, head_name: u.head_name || '', head_email: u.head_email || '' })}>Edit</button>
            <button className="xs danger" disabled={busy} onClick={() => confirm(`Delete ${kind} "${u.name}"?${kind === 'unit' ? ' Old indents keep the name.' : ''}`)
              && run({ action: kind === 'unit' ? 'delete_unit' : 'delete_designation', id: u.id }, '✓ Deleted')}>Delete</button>
          </>}
        </div>
      ))}
    </div>
  )

  return (
    <div className="content" style={{ padding: '16px 20px' }}>
      {toast && <div style={{ position: 'fixed', top: 16, right: 20, zIndex: 9999, background: '#D1FAE5', border: '1px solid #6EE7B7', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 600, color: '#065F46' }}>{toast}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 17, fontWeight: 800 }}>🏬 Branch &amp; Unit Master</span>
        <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>used by Lab → Indent ("Request Given By" fills the branch)</span>
        <span style={{ flex: 1 }} />
        {([['branches', `Branches & People (${branches.length})`], ['units', `Units (${units.length})`], ['designations', `Designations (${designations.length})`]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} className="small" onClick={() => setTab(k)}
            style={{ background: tab === k ? 'var(--accent)' : undefined, color: tab === k ? '#fff' : undefined, borderColor: tab === k ? 'var(--accent)' : undefined, fontWeight: tab === k ? 700 : 500 }}>{l}</button>
        ))}
      </div>
      {error && <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13 }}>⚠ {error}</div>}

      {tab === 'branches' && !error && (
        <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          {/* branches */}
          <div style={{ ...card, flex: '0 0 260px', maxWidth: '100%' }}>
            <div style={head}>
              <strong style={{ flex: 1, fontSize: 13 }}>Branches</strong>
              {canEdit && <button className="xs primary" onClick={() => setBranch({ ...BLANK_B })}>+ Branch</button>}
            </div>
            {branches.map(b => (
              <div key={b.id} onClick={() => { setSel(b.id); setSearch('') }}
                style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', cursor: 'pointer', fontSize: 13,
                  background: sel === b.id && !q ? 'var(--accent-light, #EFF6FF)' : undefined, borderLeft: `3px solid ${sel === b.id && !q ? 'var(--accent)' : 'transparent'}`,
                  opacity: b.is_active === false ? 0.5 : 1 }}>
                <span style={{ flex: 1, fontWeight: sel === b.id ? 700 : 500 }}>{b.name}{b.is_active === false ? ' (off)' : ''}</span>
                <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{countBy[b.id] || 0}</span>
              </div>
            ))}
          </div>

          {/* selected branch + people */}
          <div style={{ ...card, flex: '1 1 520px', minWidth: 0 }}>
            <div style={head}>
              <strong style={{ fontSize: 13 }}>{q ? `Search: "${search}"` : selBranch ? selBranch.name : 'People'}</strong>
              {!q && selBranch && canEdit && <>
                <button className="xs" onClick={() => setBranch({ id: selBranch.id, name: selBranch.name, address: selBranch.address || '', remarks: selBranch.remarks || '', is_active: selBranch.is_active !== false })}>Edit branch</button>
                <button className="xs danger" disabled={busy} onClick={() => confirm(`Delete branch ${selBranch.name}?`) && run({ action: 'delete_branch', id: selBranch.id }, '✓ Branch deleted')}>Delete</button>
              </>}
              <span style={{ flex: 1 }} />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search all people…" style={{ width: 200, padding: '5px 8px', fontSize: 12 }} />
              {canEdit && selBranch && <button className="small primary" onClick={() => setPerson({ ...BLANK_P, branch_id: selBranch.id })}>+ Add person</button>}
            </div>
            {!q && selBranch && (selBranch.address || selBranch.remarks) && (
              <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--text-secondary)', background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-light)', display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                {selBranch.address && <span>📍 {selBranch.address}</span>}
                {selBranch.remarks && <span>📝 {selBranch.remarks}</span>}
              </div>
            )}
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 620 }}>
                <thead><tr style={{ background: 'var(--bg-secondary)' }}>
                  {['Name', 'Designation', 'Mobile', 'Email', ...(q ? ['Branch'] : []), ''].map(h => <th key={h} style={th}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {shown.length === 0 && <tr><td colSpan={6} style={{ padding: 24, textAlign: 'center', color: 'var(--text-tertiary)' }}>
                    {q ? 'Nobody found.' : 'No people in this branch yet.'}</td></tr>}
                  {shown.map(p => (
                    <tr key={p.id} style={{ borderTop: '1px solid var(--border-light)', opacity: p.is_active === false ? 0.5 : 1 }}>
                      <td style={{ padding: '8px 12px', fontWeight: 600 }}>{p.name}{p.is_active === false ? ' (off)' : ''}</td>
                      <td style={{ padding: '8px 12px' }}>{p.designation || '-'}</td>
                      <td style={{ padding: '8px 12px' }}>{p.mobile ? <a href={`tel:${p.mobile}`}>{p.mobile}</a> : '-'}</td>
                      <td style={{ padding: '8px 12px' }}>{p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : '-'}</td>
                      {q && <td style={{ padding: '8px 12px' }}>{p.branch_name}</td>}
                      <td style={{ padding: '8px 12px', whiteSpace: 'nowrap', textAlign: 'right' }}>
                        {canEdit && <>
                          <button className="xs" onClick={() => setPerson({ id: p.id, branch_id: p.branch_id, name: p.name, designation: p.designation || '', mobile: p.mobile || '', email: p.email || '', is_active: p.is_active !== false })}>Edit</button>
                          <button className="xs danger" style={{ marginLeft: 4 }} disabled={busy} onClick={() => confirm(`Delete ${p.name}?`) && run({ action: 'delete_member', id: p.id }, '✓ Deleted')}>Delete</button>
                        </>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'units' && !error && <SimpleList kind="unit" rows={units} />}
      {tab === 'designations' && !error && <SimpleList kind="designation" rows={designations} />}

      {/* ── Branch popup ── */}
      {branch && (
        <div className="modal-overlay" onClick={() => setBranch(null)}>
          <div className="modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><span className="modal-title">{branch.id ? `Edit branch — ${branch.name}` : 'Add branch'}</span><button className="small" onClick={() => setBranch(null)}>✕</button></div>
            <div className="form-group"><label>Branch name *</label>
              <input value={branch.name} autoFocus placeholder="e.g. Surat" onChange={e => setBranch(b => b && ({ ...b, name: e.target.value }))} /></div>
            <div className="form-group"><label>Address</label>
              <textarea rows={2} value={branch.address} placeholder="Street, area, city, PIN" onChange={e => setBranch(b => b && ({ ...b, address: e.target.value }))} /></div>
            <div className="form-group"><label>Remarks</label>
              <textarea rows={2} value={branch.remarks} onChange={e => setBranch(b => b && ({ ...b, remarks: e.target.value }))} /></div>
            {branch.id && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 12 }}>
                <input type="checkbox" checked={branch.is_active} onChange={e => setBranch(b => b && ({ ...b, is_active: e.target.checked }))} style={{ width: 'auto', margin: 0 }} />
                Active
              </label>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setBranch(null)}>Cancel</button>
              <button className="primary" disabled={busy || !branch.name.trim()}
                onClick={async () => { if (await run({ action: 'save_branch', ...branch, id: branch.id || undefined }, `✓ Branch ${branch.name.trim()} saved`)) setBranch(null) }}>
                {busy ? 'Saving…' : '✓ Save'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Unit / Designation popup ── */}
      {simple && (
        <div className="modal-overlay" onClick={() => setSimple(null)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">{simple.id ? `Edit ${simple.kind}` : `Add ${simple.kind}`}</span>
              <button className="small" onClick={() => setSimple(null)}>✕</button>
            </div>
            <div className="form-group"><label>{simple.kind === 'unit' ? 'Unit name' : 'Designation'} *</label>
              <input value={simple.name} autoFocus placeholder={simple.kind === 'unit' ? 'e.g. UDHNA' : 'e.g. Sales Manager'}
                onChange={e => setSimple(s => s && ({ ...s, name: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') (document.getElementById('simple-save') as HTMLButtonElement | null)?.click() }} /></div>
            {simple.kind === 'unit' && <>
              <div className="form-group"><label>Unit head — name</label>
                <input value={simple.head_name || ''} placeholder="Optional" onChange={e => setSimple(s => s && ({ ...s, head_name: e.target.value }))} /></div>
              <div className="form-group"><label>Unit head — email</label>
                <input value={simple.head_email || ''} placeholder="Gets Lab approve / reject mails and the morning summary" onChange={e => setSimple(s => s && ({ ...s, head_email: e.target.value }))} /></div>
            </>}
            {simple.id && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 12 }}>
                <input type="checkbox" checked={simple.is_active} onChange={e => setSimple(s => s && ({ ...s, is_active: e.target.checked }))} style={{ width: 'auto', margin: 0 }} />
                Active
              </label>
            )}
            {simple.kind === 'designation' && simple.id && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 10 }}>Renaming also renames it on every person who has it.</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setSimple(null)}>Cancel</button>
              <button id="simple-save" className="primary" disabled={busy || !simple.name.trim()}
                onClick={async () => {
                  if (await run({ action: simple.kind === 'unit' ? 'save_unit' : 'save_designation', id: simple.id || undefined, name: simple.name, is_active: simple.is_active,
                    ...(simple.kind === 'unit' ? { head_name: simple.head_name || '', head_email: simple.head_email || '' } : {}) },
                    `✓ ${simple.name.trim()} saved`)) setSimple(null)
                }}>{busy ? 'Saving…' : '✓ Save'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Person popup ── */}
      {person && (
        <div className="modal-overlay" onClick={() => setPerson(null)}>
          <div className="modal" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header"><span className="modal-title">{person.id ? `Edit ${person.name}` : 'Add person'}</span><button className="small" onClick={() => setPerson(null)}>✕</button></div>
            <div className="form-group"><label>Name *</label>
              <input value={person.name} onChange={e => setPerson(p => p && ({ ...p, name: e.target.value }))} autoFocus /></div>
            <div className="form-group"><label>Branch *</label>
              <select value={person.branch_id} onChange={e => setPerson(p => p && ({ ...p, branch_id: e.target.value }))}>
                {branches.filter(b => b.is_active !== false || b.id === person.branch_id).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select></div>
            <div className="form-group"><label>Designation</label>
              <select value={person.designation} onChange={e => setPerson(p => p && ({ ...p, designation: e.target.value }))}>
                <option value="">— Choose —</option>
                {designations.filter(d => d.is_active !== false || d.name === person.designation).map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
                {person.designation && !designations.some(d => d.name === person.designation) && <option value={person.designation}>{person.designation} (not in master)</option>}
              </select>
              {designations.length === 0 && <div style={{ fontSize: 11, color: '#B45309', marginTop: 3 }}>No designations yet — add them in the Designations tab.</div>}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <div className="form-group" style={{ flex: 1 }}><label>Mobile</label>
                <input value={person.mobile} inputMode="tel" placeholder="98xxxxxxxx" onChange={e => setPerson(p => p && ({ ...p, mobile: e.target.value }))} /></div>
              <div className="form-group" style={{ flex: 1.4 }}><label>Email</label>
                <input type="email" value={person.email} placeholder="name@company.com" onChange={e => setPerson(p => p && ({ ...p, email: e.target.value }))} /></div>
            </div>
            {person.id && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 12 }}>
                <input type="checkbox" checked={person.is_active} onChange={e => setPerson(p => p && ({ ...p, is_active: e.target.checked }))} style={{ width: 'auto', margin: 0 }} />
                Active (shown on Lab Indent)
              </label>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setPerson(null)}>Cancel</button>
              <button className="primary" disabled={busy || !person.name.trim() || !person.branch_id}
                onClick={async () => { if (await run({ action: 'save_member', ...person, id: person.id || undefined }, `✓ ${person.name.trim()} saved`)) setPerson(null) }}>
                {busy ? 'Saving…' : '✓ Save'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
