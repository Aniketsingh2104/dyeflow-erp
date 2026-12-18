'use client'

import { useState, useEffect, useRef } from 'react'
import { useIsMobile } from '@/lib/useIsMobile'

interface Batch {
  batchId: string
  batchIdLabel?: string
  orderNumber: string
  orderId?: string
  color: string
  processCode?: string
  processName?: string
  kg: number
  type?: string
  note?: string
  alone?: boolean   // SCQ / Washing — runs alone, never in a group (Process Master "Runs alone")
}

interface CollabGroup {
  id: string
  batches: Batch[]
  totalKg: number
  processCode: string
  processName: string
}

/** A numbered group on this machine that can still take batches (collab top-up) */
export interface OpenGroup {
  num: number
  code: string
  processName: string
  color: string
  kg: number
  plannedDate: string         // YYYY-MM-DD ('' = none)
  members: { label: string; kg: number }[]
}
/** a waiting batch joining an open group */
export interface GroupJoin { batchId: string; num: number; code: string }

interface BatchCollaborationModalProps {
  isOpen: boolean
  onClose: () => void
  availableBatches: Batch[]
  machineCapacity: number
  machineName: string
  /** Factory Settings → Max batch load % (group limit) */
  loadPct?: number
  openGroups?: OpenGroup[]
  isAdmin?: boolean
  todayYMD?: string
  onConfirm: (groups: CollabGroup[], skipBatchIds: string[], joins: GroupJoin[], anyColour: boolean) => void
}
const sameColour = (a: string, b: string) => (a || '').trim().toUpperCase() === (b || '').trim().toUpperCase()
const ddmm = (ymd: string) => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : ''

const processColors: Record<string, { bg: string; text: string }> = {
  S:    { bg: '#DBEAFE', text: '#1D4ED8' },
  D:    { bg: '#EDE9FE', text: '#6D28D9' },
  S2:   { bg: '#CFFAFE', text: '#0E7490' },
  Add:  { bg: '#FEF3C7', text: '#92400E' },
  Lev:  { bg: '#D1FAE5', text: '#065F46' },
  Fix:  { bg: '#FEE2E2', text: '#991B1B' },
  Wash: { bg: '#E0F2FE', text: '#0369A1' },
  Rc:   { bg: '#F3E8FF', text: '#7E22CE' },
}
const getPS = (code?: string) => processColors[code || ''] || { bg: '#F3F4F6', text: '#374151' }

const groupByColorProcess = (batches: Batch[]) => {
  const map: Record<string, { color: string; processCode: string; processName: string; alone: boolean; batches: Batch[] }> = {}
  for (const b of batches) {
    // runs alone: one list per step, any colour, in the order the batches came
    const key = b.alone ? `__alone__${b.processCode || ''}` : `${(b.color || '').trim()}____${b.processCode || ''}`
    if (!map[key]) map[key] = { color: b.alone ? 'Any colour' : b.color || '', processCode: b.processCode || '', processName: b.processName || b.processCode || '', alone: !!b.alone, batches: [] }
    map[key].batches.push(b)
  }
  return Object.values(map)
}

export default function BatchCollaborationModal({ isOpen, onClose, availableBatches, machineCapacity, machineName, onConfirm,
  loadPct = 80, openGroups = [], isAdmin = false, todayYMD = '' }: BatchCollaborationModalProps) {
  const isMobile = useIsMobile()   // phone: full screen, the two columns stack
  const [collabGroups,    setCollabGroups]    = useState<CollabGroup[]>([])
  const [selectedIds,     setSelectedIds]     = useState<Set<string>>(new Set())
  const [selectedProcess, setSelectedProcess] = useState<string>('')
  const [checkedIds,      setCheckedIds]      = useState<Set<string>>(new Set())
  // collab top-up: batch id → the open group (num|code) it joins
  const [joins,           setJoins]           = useState<Record<string, string>>({})
  const [anyColour,       setAnyColour]       = useState(false)

  // Start clean only when the popup OPENS. It used to start again whenever
  // availableBatches changed — and the machine page passes a new list on every
  // render, so its 30-second auto refresh wiped the collab groups being made.
  const wasOpen = useRef(false)
  useEffect(() => {
    const opening = isOpen && !wasOpen.current
    wasOpen.current = isOpen
    if (opening) {
      setCollabGroups([])
      setSelectedIds(new Set())
      setSelectedProcess('')
      setCheckedIds(new Set(availableBatches.map(b => b.batchId)))
      setJoins({})
      setAnyColour(false)
    }
  }, [isOpen, availableBatches])   // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null

  const targetKg       = Math.round(machineCapacity * loadPct) / 100
  const isBatchInGroup = (id: string) => !!joins[id] || collabGroups.some(g => g.batches.some(b => b.batchId === id))
  const gKey = (g: OpenGroup) => `${g.num}|${g.code}`
  const joinedTo = (g: OpenGroup) => availableBatches.filter(b => joins[b.batchId] === gKey(g))
  const groupKg = (g: OpenGroup) => g.kg + joinedTo(g).reduce((s, b) => s + b.kg, 0)
  // ➕ the selected batches join open group g — same process, same colour (admin may override), within the limit
  const addToOpen = (g: OpenGroup) => {
    const sel = availableBatches.filter(b => selectedIds.has(b.batchId) && !isBatchInGroup(b.batchId))
    if (!sel.length) { alert('Select the batches to add first (left side)'); return }
    if (sel.some(b => b.processCode !== g.code)) { alert(`#${g.num} is a ${g.processName} group — only ${g.processName} batches can join it.`); return }
    const other = sel.filter(b => !sameColour(b.color, g.color))
    if (other.length && !(isAdmin && anyColour)) {
      alert(`Only ${g.color || 'the same colour'} can join #${g.num}: ${other.map(b => `${b.batchIdLabel || b.batchId} is ${b.color}`).join(', ')}` + (isAdmin ? '\n\nTick "Any colour (admin)" to add it anyway.' : '')); return
    }
    const total = groupKg(g) + sel.reduce((s, b) => s + b.kg, 0)
    if (total > targetKg + 1e-6) { alert(`#${g.num} would be ${total.toFixed(1)} Kg — over the limit of ${targetKg} Kg (${loadPct} % of ${machineCapacity} Kg).`); return }
    if (g.plannedDate && todayYMD && g.plannedDate <= todayYMD
      && !confirm(`#${g.num} was planned for ${ddmm(g.plannedDate)}.\nMake sure it hasn't gone into the machine yet.\n\nAdd anyway?`)) return
    setJoins(j => { const n = { ...j }; for (const b of sel) n[b.batchId] = gKey(g); return n })
    setCheckedIds(c => { const n = new Set(c); for (const b of sel) n.add(b.batchId); return n })
    setSelectedIds(new Set()); setSelectedProcess('')
  }
  const unjoin = (id: string) => setJoins(j => { const n = { ...j }; delete n[id]; return n })
  // An open group is shown only when a waiting batch here can join it: same
  // process, same colour (admin "Any colour" shows the others too) and it fits
  // the room left. A group that already got a batch in this popup stays.
  const canJoin = (g: OpenGroup, b: Batch) => !b.alone && b.processCode === g.code && ((isAdmin && anyColour) || sameColour(b.color, g.color))
    && b.kg <= targetKg - groupKg(g) + 1e-6
  const freeBatches    = availableBatches.filter(b => !isBatchInGroup(b.batchId))
  const shownGroups = openGroups.filter(g => joinedTo(g).length > 0 || freeBatches.some(b => canJoin(g, b)))
  const colorGroups    = groupByColorProcess(freeBatches)

  const toggleSelect = (batch: Batch) => {
    if (batch.alone) return   // SCQ / Washing never go into a group
    const s = new Set(selectedIds)
    if (s.has(batch.batchId)) {
      s.delete(batch.batchId)
      if (s.size === 0) setSelectedProcess('')
    } else {
      if (s.size === 0) setSelectedProcess(batch.processCode || '')
      else if (batch.processCode !== selectedProcess) return
      s.add(batch.batchId)
    }
    setSelectedIds(s)
  }

  const createGroup = () => {
    if (selectedIds.size < 2) { alert('Select at least 2 batches'); return }
    const sel = freeBatches.filter(b => selectedIds.has(b.batchId))
    const totalKg = sel.reduce((s, b) => s + b.kg, 0)
    if (totalKg > machineCapacity && !confirm(`Total ${totalKg}kg exceeds capacity ${machineCapacity}kg. Continue?`)) return
    setCollabGroups(prev => [...prev, { id: `g-${Date.now()}`, batches: sel, totalKg, processCode: sel[0].processCode || '', processName: sel[0].processName || sel[0].processCode || '' }])
    setSelectedIds(new Set())
    setSelectedProcess('')
  }

  const removeGroup = (id: string) => setCollabGroups(g => g.filter(x => x.id !== id))
  const removeBatch = (groupId: string, batchId: string) =>
    setCollabGroups(g => g.map(x => x.id !== groupId ? x : { ...x, batches: x.batches.filter(b => b.batchId !== batchId), totalKg: x.batches.filter(b => b.batchId !== batchId).reduce((s, b) => s + b.kg, 0) }).filter(x => x.batches.length >= 2))

  const toggleChecked = (id: string) => { const s = new Set(checkedIds); s.has(id) ? s.delete(id) : s.add(id); setCheckedIds(s) }

  const handleConfirm = () => {
    const inGroups = new Set([...collabGroups.flatMap(g => g.batches.map(b => b.batchId)), ...Object.keys(joins)])
    const joinList: GroupJoin[] = Object.entries(joins).map(([batchId, k]) => { const [num, code] = k.split('|'); return { batchId, num: Number(num), code } })
    onConfirm(collabGroups, availableBatches.filter(b => !inGroups.has(b.batchId) && !checkedIds.has(b.batchId)).map(b => b.batchId), joinList, isAdmin && anyColour)
    onClose()
  }

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.5)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding: isMobile ? 0 : 20 }}>
      {/* Modal box — fixed height so inner panels can scroll */}
      <div style={{ background:'white', borderRadius: isMobile ? 0 : 12, width:'100%', maxWidth:1100, height: isMobile ? '100dvh' : '88vh', display:'flex', flexDirection:'column', boxShadow:'0 20px 25px -5px rgba(0,0,0,0.1)' }}>

        {/* ── Header (fixed) ─────────────────────────────────────────────── */}
        <div style={{ padding: isMobile ? '12px 14px' : '16px 24px', borderBottom:'1px solid #E2E8F0', flexShrink:0, display:'flex', alignItems:'flex-start', justifyContent:'space-between' }}>
          <div>
            <div style={{ fontSize:17, fontWeight:700 }}>Review batch collaboration — {machineName}</div>
            <div style={{ fontSize:12, color:'#718096', marginTop:2 }}>Capacity: <strong>{machineCapacity} Kg</strong> · Group limit: <strong>{targetKg} Kg ({loadPct} %)</strong> · numbering in shade order (Light → Medium → Dark → Extra Dark) · SCQ / Washing: in the order batches came, each alone</div>
            <div style={{ fontSize:11, color:'#10B981', marginTop:3, fontWeight:600 }}>✓ Checked batches will be numbered · Only same-process batches can be grouped together</div>
          </div>
          <button onClick={onClose} style={{ background:'none', border:'none', fontSize:22, cursor:'pointer', color:'#718096' }}>×</button>
        </div>

        {/* ── Body (fills remaining height, no overflow) ─────────────────── */}
        <div style={{ flex:1, display:'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gridTemplateRows: isMobile ? '1fr auto' : undefined, gap: isMobile ? 10 : 20, padding: isMobile ? 10 : 20, overflow: isMobile ? 'auto' : 'hidden', minHeight:0 }}>

          {/* ── LEFT COLUMN ── */}
          <div style={{ display:'flex', flexDirection:'column', overflow:'hidden', minHeight:0 }}>

            {/* Title — fixed */}
            <div style={{ fontSize:13, fontWeight:700, marginBottom:8, flexShrink:0 }}>
              📦 Available Batches ({freeBatches.length})
            </div>

            {/* Process lock banner — fixed */}
            {selectedIds.size > 0 && (() => {
              const ps = getPS(selectedProcess)
              return (
                <div style={{ fontSize:11, fontWeight:600, marginBottom:8, padding:'6px 10px', borderRadius:6, background:ps.bg, color:ps.text, display:'flex', alignItems:'center', gap:6, flexShrink:0 }}>
                  <span>⚡ {selectedIds.size} selected — locked to:</span>
                  <span style={{ padding:'1px 8px', borderRadius:10, background:'white', border:`1px solid ${ps.text}`, color:ps.text }}>{selectedProcess}</span>
                </div>
              )
            })()}

            {/* Batch list — SCROLLABLE */}
            <div style={{ flex:1, overflowY:'auto', minHeight:0 }}>
              {colorGroups.length === 0 && (
                <div style={{ padding:30, textAlign:'center', color:'#9CA3AF', fontSize:12 }}>All batches are in collab groups</div>
              )}
              {colorGroups.map(group => {
                const ps = getPS(group.processCode)
                const totalKg = group.batches.reduce((s, b) => s + b.kg, 0)
                const lockedOut = selectedIds.size > 0 && group.processCode !== selectedProcess
                return (
                  <div key={`${group.color}-${group.processCode}`} style={{ marginBottom:10, border:'1px solid #E2E8F0', borderRadius:8, overflow:'hidden', opacity: lockedOut ? 0.4 : 1 }}>
                    <div style={{ padding:'8px 12px', background:'#F9FAFB', borderBottom:'1px solid #E2E8F0', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                      <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                        <span style={{ fontSize:13, fontWeight:700, color:'#E53E3E' }}>{group.color}</span>
                        <span style={{ fontSize:11, fontWeight:700, padding:'2px 10px', borderRadius:10, background:ps.bg, color:ps.text }}>{group.processName}</span>
                        {group.alone && <span style={{ fontSize:11, color:'#0369A1', fontWeight:600 }}>runs alone · in the order batches came · no collab</span>}
                      </div>
                      <span style={{ fontSize:11, color:'#718096' }}>{group.batches.length} batch{group.batches.length !== 1 ? 'es' : ''} · {Math.round(totalKg * 100) / 100} Kg{!group.alone && totalKg < targetKg && <span style={{ color:'#F59E0B', marginLeft:4 }}>⚠ Low</span>}</span>
                    </div>
                    <div style={{ padding:6 }}>
                      {group.batches.map(batch => {
                        const isSel = selectedIds.has(batch.batchId)
                        return (
                          <div key={batch.batchId} onClick={() => !lockedOut && toggleSelect(batch)}
                            style={{ padding:'7px 10px', marginBottom:3, borderRadius:6, display:'flex', alignItems:'center', gap:8,
                              background: isSel ? ps.bg : 'white', border: isSel ? `2px solid ${ps.text}` : '1px solid #E2E8F0',
                              cursor: lockedOut ? 'not-allowed' : batch.alone ? 'default' : 'pointer', opacity: checkedIds.has(batch.batchId) ? 1 : 0.5 }}>
                            <input type="checkbox" checked={checkedIds.has(batch.batchId)}
                              onChange={e => { e.stopPropagation(); toggleChecked(batch.batchId) }}
                              onClick={e => e.stopPropagation()}
                              style={{ width:14, height:14, accentColor:'#48BB78', flexShrink:0, cursor:'pointer' }} />
                            <div style={{ flex:1, minWidth:0 }}>
                              <div style={{ fontSize:12, fontWeight:700, color:'#1A202C' }}>{batch.batchIdLabel || batch.batchId}</div>
                              <div style={{ fontSize:10, color:'#718096' }}>{batch.orderNumber} · {batch.kg} Kg</div>
                            </div>
                            <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:8, background:ps.bg, color:ps.text, border:`1px solid ${ps.text}`, flexShrink:0 }}>{group.processName}</span>
                            {!batch.alone && <div style={{ width:15, height:15, borderRadius:3, flexShrink:0, border: isSel ? `2px solid ${ps.text}` : '2px solid #CBD5E0', background: isSel ? ps.text : 'white', display:'flex', alignItems:'center', justifyContent:'center', color:'white', fontSize:9 }}>{isSel && '✓'}</div>}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Create Collab button — ALWAYS VISIBLE at bottom */}
            <button onClick={createGroup} disabled={selectedIds.size < 2}
              style={{ width:'100%', padding:'10px 0', fontSize:13, fontWeight:600, border:'none', borderRadius:6, marginTop:8, flexShrink:0,
                background: selectedIds.size >= 2 ? '#6366F1' : '#CBD5E0', color:'white', cursor: selectedIds.size >= 2 ? 'pointer' : 'not-allowed' }}>
              ➕ Create Collab Group ({selectedIds.size} selected)
            </button>
          </div>

          {/* ── RIGHT COLUMN ── */}
          <div style={{ display:'flex', flexDirection:'column', overflow:'hidden', minHeight:0 }}>
            <div style={{ flex:1, overflowY:'auto', minHeight:0 }}>
              {isAdmin && shownGroups.length === 0 && openGroups.length > 0 && (
                <label style={{ display:'flex', alignItems:'center', gap:6, fontSize:11, color:'#92400E', marginBottom:10, cursor:'pointer' }}>
                  <input type="checkbox" checked={anyColour} onChange={e => setAnyColour(e.target.checked)} />
                  Any colour (admin) — show the {openGroups.length} open group{openGroups.length === 1 ? '' : 's'} of other colours too
                </label>
              )}
              {shownGroups.length > 0 && (
                <div style={{ marginBottom:14, padding:10, background:'#EFF6FF', border:'1px solid #BFDBFE', borderRadius:8 }}>
                  <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:6 }}>
                    <span style={{ fontSize:13, fontWeight:700 }}>📂 Open groups for these colours ({shownGroups.length})</span>
                    {isAdmin && <label style={{ marginLeft:'auto', fontSize:11, color:'#92400E', display:'flex', alignItems:'center', gap:4, cursor:'pointer' }}>
                      <input type="checkbox" checked={anyColour} onChange={e => setAnyColour(e.target.checked)} />Any colour (admin)</label>}
                  </div>
                  <div style={{ fontSize:11, color:'#4B5563', marginBottom:8 }}>Numbered, not done yet, and a batch of the same colour is waiting here — select it on the left, then ➕ Add to put it in the same number.</div>
                  {shownGroups.map(g => {
                    const ps = getPS(g.code)
                    const kg = groupKg(g), joined = joinedTo(g)
                    const room = Math.max(0, targetKg - kg)
                    const late = !!(g.plannedDate && todayYMD && g.plannedDate <= todayYMD)
                    return (
                      <div key={gKey(g)} style={{ background:'white', border:'1px solid #E2E8F0', borderRadius:8, padding:'8px 10px', marginBottom:8 }}>
                        <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                          <b style={{ fontSize:14 }}>#{g.num}</b>
                          <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:8, background:ps.bg, color:ps.text }}>{g.processName}</span>
                          <b style={{ fontSize:12, color:'#E53E3E' }}>{g.color || '—'}</b>
                          <span style={{ marginLeft:'auto', fontSize:11, color: late ? '#B45309' : '#718096' }}>{g.plannedDate ? `planned ${ddmm(g.plannedDate)}` : 'no date'}</span>
                        </div>
                        <div style={{ fontSize:11, color:'#4B5563', marginTop:2 }}>{g.members.map(m => `${m.label} ${m.kg} Kg`).join(' · ')}</div>
                        <div style={{ fontSize:11, color:'#1D4ED8', marginTop:2 }}>Can join: {freeBatches.filter(b => canJoin(g, b)).map(b => `${b.batchIdLabel || b.batchId} (${b.color}, ${b.kg} Kg)`).join(' · ') || '—'}</div>
                        <div style={{ height:7, background:'#E2E8F0', borderRadius:4, overflow:'hidden', margin:'6px 0 3px', display:'flex' }}>
                          <div style={{ width:`${Math.min(100, g.kg / targetKg * 100)}%`, background:'#48BB78' }} />
                          <div style={{ width:`${Math.min(100, (kg - g.kg) / targetKg * 100)}%`, background:'#60A5FA' }} />
                        </div>
                        {joined.map(b => (
                          <div key={b.batchId} style={{ fontSize:11, display:'flex', alignItems:'center', gap:6, padding:'2px 0' }}>
                            <span style={{ color:'#1D4ED8', fontWeight:700 }}>+ {b.batchIdLabel || b.batchId}</span><span style={{ color:'#718096' }}>{b.color} · {b.kg} Kg</span>
                            <button onClick={() => unjoin(b.batchId)} style={{ marginLeft:'auto', padding:'1px 6px', fontSize:10, border:'1px solid #E2E8F0', borderRadius:3, background:'white', color:'#718096', cursor:'pointer' }}>✕</button>
                          </div>
                        ))}
                        <div style={{ display:'flex', alignItems:'center', gap:8, marginTop:4 }}>
                          <span style={{ fontSize:11, color:'#374151' }}><b>{kg.toFixed(1)} / {targetKg} Kg</b> · room {room.toFixed(1)} Kg</span>
                          <button onClick={() => addToOpen(g)} disabled={selectedIds.size === 0}
                            style={{ marginLeft:'auto', padding:'4px 10px', fontSize:11, fontWeight:700, border:'none', borderRadius:5,
                              background: selectedIds.size ? '#2563EB' : '#CBD5E0', color:'white', cursor: selectedIds.size ? 'pointer' : 'not-allowed' }}>
                            ➕ Add selected{selectedIds.size ? ` (${selectedIds.size})` : ''}
                          </button>
                        </div>
                        {late && <div style={{ fontSize:10, color:'#B45309', marginTop:3 }}>⚠ Planned for {ddmm(g.plannedDate)} — make sure it hasn't gone into the machine yet</div>}
                      </div>
                    )
                  })}
                </div>
              )}
              <div style={{ fontSize:13, fontWeight:700, marginBottom:8 }}>🤝 New collaboration groups ({collabGroups.length})</div>
              {collabGroups.length === 0 ? (
                <div style={{ padding:'40px 20px', textAlign:'center', border:'2px dashed #E2E8F0', borderRadius:8, color:'#718096' }}>
                  <div style={{ fontSize:30, marginBottom:8 }}>🎯</div>
                  <div style={{ fontSize:13, fontWeight:600, marginBottom:4 }}>No collaboration groups yet</div>
                  <div style={{ fontSize:11 }}>Select batches of the same process from the left, then click "Create Collab Group"</div>
                </div>
              ) : collabGroups.map((group, idx) => {
                const ps = getPS(group.processCode)
                const pct = (group.totalKg / machineCapacity) * 100
                const over = group.totalKg > machineCapacity
                return (
                  <div key={group.id} style={{ marginBottom:12, border: over ? '2px solid #FC8181' : '2px solid #68D391', borderRadius:8, overflow:'hidden', background: over ? '#FFF5F5' : '#F0FFF4' }}>
                    <div style={{ padding:'10px 12px', background: over ? '#FED7D7' : '#C6F6D5', borderBottom: over ? '1px solid #FC8181' : '1px solid #68D391', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                      <div>
                        <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                          <span style={{ fontSize:13, fontWeight:700 }}>Collab #{idx + 1}</span>
                          <span style={{ fontSize:11, fontWeight:700, padding:'2px 10px', borderRadius:10, background:ps.bg, color:ps.text }}>{group.processName}</span>
                        </div>
                        <div style={{ fontSize:11, color:'#555', marginTop:2 }}>{group.batches.length} batches · {group.totalKg.toFixed(1)} Kg{over && ' ⚠️ OVER CAPACITY'}</div>
                      </div>
                      <button onClick={() => removeGroup(group.id)} style={{ padding:'3px 10px', fontSize:11, border:'none', borderRadius:4, background:'#FC8181', color:'white', cursor:'pointer' }}>Remove</button>
                    </div>
                    <div style={{ padding:'8px 12px 4px' }}>
                      <div style={{ height:7, background:'#E2E8F0', borderRadius:4, overflow:'hidden' }}>
                        <div style={{ height:'100%', width:`${Math.min(pct,100)}%`, background: over ? '#FC8181' : '#48BB78' }} />
                      </div>
                      <div style={{ fontSize:10, color:'#718096', textAlign:'center', marginTop:2 }}>{pct.toFixed(1)}% · {group.totalKg} / {machineCapacity} Kg</div>
                    </div>
                    <div style={{ padding:'4px 8px 8px' }}>
                      {group.batches.map(batch => (
                        <div key={batch.batchId} style={{ padding:'6px 10px', marginBottom:3, background:'white', border:'1px solid #E2E8F0', borderRadius:6, display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                          <div>
                            <div style={{ fontSize:12, fontWeight:600 }}>{batch.batchIdLabel || batch.batchId}</div>
                            <div style={{ fontSize:10, color:'#718096' }}>{batch.orderNumber} · {batch.kg} Kg</div>
                          </div>
                          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                            <span style={{ fontSize:10, fontWeight:700, padding:'2px 7px', borderRadius:8, background:ps.bg, color:ps.text }}>{group.processName}</span>
                            <button onClick={() => removeBatch(group.id, batch.batchId)} style={{ padding:'2px 6px', fontSize:10, border:'1px solid #E2E8F0', borderRadius:3, background:'white', color:'#718096', cursor:'pointer' }}>✕</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* ── Footer (fixed) ─────────────────────────────────────────────── */}
        <div style={{ padding:'12px 24px', borderTop:'1px solid #E2E8F0', display:'flex', alignItems:'center', justifyContent:'space-between', background:'#F7FAFC', flexShrink:0 }}>
          <div style={{ fontSize:12, color:'#718096' }}>{collabGroups.length} new group{collabGroups.length !== 1 ? 's' : ''}{Object.keys(joins).length ? ` · ${Object.keys(joins).length} joining open groups` : ''} · {freeBatches.length} batch{freeBatches.length !== 1 ? 'es' : ''} available</div>
          <div style={{ display:'flex', gap:8 }}>
            <button onClick={onClose} style={{ padding:'8px 18px', fontSize:13, fontWeight:600, border:'1px solid #E2E8F0', borderRadius:6, background:'white', color:'#718096', cursor:'pointer' }}>Cancel</button>
            <button onClick={handleConfirm} style={{ padding:'8px 18px', fontSize:13, fontWeight:600, border:'none', borderRadius:6, background:'#48BB78', color:'white', cursor:'pointer' }}>✓ Run Numbering</button>
          </div>
        </div>
      </div>
    </div>
  )
}
