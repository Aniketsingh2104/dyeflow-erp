// Period report (Reports page): what happened between two India dates.
//   orders received  — the order's created date
//   process steps    — a step counts on the day it was marked ✓ Done, with the batch's kg
//   dispatched       — the batch's Dispatch step marked done
//   faulty / FOB     — the day the record was raised
// "open now" columns are today's position, not the period's. Pure — tested in tests/periodReport.test.ts.
import { canonicalCode } from './processCodes'
import { isFaultyOpen, isFaultyRepairing, isFobOpen, isFobRepairing } from './recordStatus'

export interface PeriodInput {
  from: string; to: string                       // YYYY-MM-DD, both included
  ymd: (ts: any) => string                       // India date of a timestamp
  orders: { id: string; party?: string | null; qty_kg?: any; status?: string | null; supervisor_id?: string | null; created_at?: any }[]
  steps: { process_code: string; status: string; done_at?: any; order_id?: string | null; kg?: any }[]
  faulty: { order_id?: string | null; process_code?: string | null; faulty_type?: string | null; faulty_kg?: any; status?: string | null; created_at?: any }[]
  fob: { order_id?: string | null; process_code?: string | null; fob_type?: string | null; fob_kind?: string | null; fob_kg?: any; status?: string | null; created_at?: any }[]
  procs: { code: string; name: string; display_order?: number | null }[]
  supervisors: { id: string; name: string }[]
}
const num = (v: any) => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
const r1 = (n: number) => Math.round(n * 10) / 10
const blank = () => ({ orders: 0, ordersKg: 0, steps: 0, stepsKg: 0, dispatched: 0, dispatchedKg: 0, faulty: 0, faultyKg: 0, fob: 0, fobKg: 0 })
type Sums = ReturnType<typeof blank>
const DISPATCH = 'Dispatch'
const OPEN_WAIT = ['new', 'pending', 'assigned', 'hold'], OPEN_RUN = ['splitting', 'in-process']

export function periodReport(inp: PeriodInput) {
  const { from, to, ymd } = inp
  const inside = (ts: any) => { if (!ts) return ''; const d = ymd(ts); return d >= from && d <= to ? d : '' }
  const orderOf = new Map(inp.orders.map(o => [o.id, o]))
  const supName = new Map(inp.supervisors.map(s => [s.id, s.name]))
  const procName = new Map(inp.procs.map(p => [canonicalCode(p.code), p.name]))
  const procOrder = new Map(inp.procs.map((p, i) => [canonicalCode(p.code), p.display_order ?? i]))
  const NONE = 'No supervisor'
  const supOf = (orderId?: string | null) => { const o = orderId ? orderOf.get(orderId) : null; return (o?.supervisor_id && supName.get(o.supervisor_id)) || NONE }
  const partyOf = (orderId?: string | null) => String((orderId ? orderOf.get(orderId)?.party : '') || '').trim() || '(no party)'

  const totals = blank()
  const day = new Map<string, Sums>(), proc = new Map<string, Sums>(), sup = new Map<string, Sums>(), party = new Map<string, Sums>()
  const at = (m: Map<string, Sums>, k: string) => { let v = m.get(k); if (!v) { v = blank(); m.set(k, v) } return v }
  const add = (d: string, pcode: string | null, orderId: string | null | undefined, f: (s: Sums) => void) => {
    f(totals); f(at(day, d)); if (pcode) f(at(proc, pcode)); f(at(sup, supOf(orderId))); f(at(party, partyOf(orderId)))
  }

  for (const o of inp.orders) {
    const d = inside(o.created_at); if (!d || o.status === 'cancelled') continue
    add(d, null, o.id, s => { s.orders++; s.ordersKg += num(o.qty_kg) })
  }
  for (const st of inp.steps) {
    if (st.status !== 'done') continue
    const d = inside(st.done_at); if (!d) continue
    const c = canonicalCode(st.process_code), kg = num(st.kg)
    add(d, c, st.order_id, s => { s.steps++; s.stepsKg += kg; if (c === DISPATCH) { s.dispatched++; s.dispatchedKg += kg } })
  }
  // faulty / FOB: by process + type, with where each stands today
  const issues = new Map<string, { kind: string; code: string; process: string; type: string; n: number; kg: number; open: number; repairing: number; closed: number }>()
  const issue = (kind: string, code: string, type: string, kg: number, open: boolean, rep: boolean) => {
    const k = `${kind}|${code}|${type}`
    let v = issues.get(k); if (!v) { v = { kind, code, process: procName.get(code) || code || '—', type, n: 0, kg: 0, open: 0, repairing: 0, closed: 0 }; issues.set(k, v) }
    v.n++; v.kg += kg; if (open) v.open++; else if (rep) v.repairing++; else v.closed++
  }
  for (const f of inp.faulty) {
    const d = inside(f.created_at); if (!d) continue
    const c = canonicalCode(f.process_code || ''), kg = num(f.faulty_kg)
    add(d, c || null, f.order_id, s => { s.faulty++; s.faultyKg += kg })
    issue('Faulty', c, String(f.faulty_type || '').trim() || '—', kg, isFaultyOpen(f), isFaultyRepairing(f))
  }
  for (const f of inp.fob) {
    const d = inside(f.created_at); if (!d) continue
    const c = canonicalCode(f.process_code || ''), kg = num(f.fob_kg)
    add(d, c || null, f.order_id, s => { s.fob++; s.fobKg += kg })
    issue('FOB', c, [f.fob_type, f.fob_kind].filter(Boolean).join(' · ') || '—', kg, isFobOpen(f), isFobRepairing(f))
  }

  // today's position (not the period): orders waiting / running per supervisor, open kg per party
  const supNow = new Map<string, { waiting: number; running: number }>(), partyNow = new Map<string, number>()
  for (const o of inp.orders) {
    const s = String(o.status || 'new'); const w = OPEN_WAIT.includes(s), r = OPEN_RUN.includes(s)
    if (!w && !r) continue
    const k = supOf(o.id); const v = supNow.get(k) || { waiting: 0, running: 0 }; if (w) v.waiting++; else v.running++; supNow.set(k, v)
    const p = partyOf(o.id); partyNow.set(p, (partyNow.get(p) || 0) + num(o.qty_kg))
  }

  const tidy = (s: Sums) => ({ ...s, ordersKg: r1(s.ordersKg), stepsKg: r1(s.stepsKg), dispatchedKg: r1(s.dispatchedKg), faultyKg: r1(s.faultyKg), fobKg: r1(s.fobKg) })
  const supKeys = new Set([...sup.keys(), ...supNow.keys()]), partyKeys = new Set([...party.keys(), ...partyNow.keys()])
  return {
    from, to, totals: tidy(totals),
    byDay: [...day.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([d, s]) => ({ day: d, ...tidy(s) })),
    byProcess: [...proc.entries()].sort((a, b) => (procOrder.get(a[0]) ?? 999) - (procOrder.get(b[0]) ?? 999))
      .map(([c, s]) => ({ code: c, name: procName.get(c) || c, ...tidy(s),
        // faulty + FOB kg against the kg that passed this process in the period (null = nothing passed)
        issuePct: s.stepsKg > 0 ? r1((s.faultyKg + s.fobKg) / s.stepsKg * 100) : null })),
    bySupervisor: [...supKeys].map(k => ({ name: k, ...tidy(sup.get(k) || blank()), waitingNow: supNow.get(k)?.waiting || 0, runningNow: supNow.get(k)?.running || 0 }))
      .sort((a, b) => (a.name === NONE ? 1 : 0) - (b.name === NONE ? 1 : 0) || b.orders - a.orders || a.name.localeCompare(b.name)),
    byParty: [...partyKeys].map(k => ({ party: k, ...tidy(party.get(k) || blank()), openKgNow: r1(partyNow.get(k) || 0) }))
      .sort((a, b) => b.ordersKg - a.ordersKg || b.openKgNow - a.openKgNow || a.party.localeCompare(b.party)),
    issues: [...issues.values()].map(v => ({ ...v, kg: r1(v.kg) })).sort((a, b) => a.kind.localeCompare(b.kind) || b.kg - a.kg),
  }
}
export type PeriodReport = ReturnType<typeof periodReport>

/** the ready-made periods (India dates) */
export function periodOf(key: string, today: string): { from: string; to: string } {
  const d = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
  const y = today.slice(0, 4), m = today.slice(5, 7)
  if (key === 'today') return { from: today, to: today }
  if (key === 'yesterday') return { from: d(today, -1), to: d(today, -1) }
  if (key === 'week') { const wd = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7; return { from: d(today, -wd), to: today } }   // Monday → today
  if (key === 'lastmonth') { const first = `${y}-${m}-01`; const end = d(first, -1); return { from: end.slice(0, 8) + '01', to: end } }
  return { from: `${y}-${m}-01`, to: today }     // 'month'
}

/** the period as a WhatsApp message (Reports → WhatsApp summary) — same numbers as the page */
export function whatsappText(rep: PeriodReport): string {
  const dmy = (d: string) => d.split('-').reverse().join('/')
  const kg = (v: number) => (Math.round(v * 10) / 10).toLocaleString('en-IN')
  const day = (d: string) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(d + 'T00:00:00Z').getUTCDay()]
  const t = rep.totals
  const L: string[] = ['🏭 *DyeFlow Production Summary*',
    rep.from === rep.to ? `📅 ${dmy(rep.from)} (${day(rep.from)})` : `📅 ${dmy(rep.from)} to ${dmy(rep.to)}`, '',
    '📊 *OVERVIEW*',
    `• Orders received: *${t.orders}* (${kg(t.ordersKg)} kg)`,
    `• Steps done: *${t.steps}* (${kg(t.stepsKg)} kg)`,
    `• Dispatched: *${t.dispatched}* (${kg(t.dispatchedKg)} kg)`,
    `• Faulty raised: *${t.faulty}* (${kg(t.faultyKg)} kg)`,
    `• FOB raised: *${t.fob}* (${kg(t.fobKg)} kg)`]
  const procs = rep.byProcess.filter(p => p.steps > 0)
  if (procs.length) { L.push('', '⚙️ *STEPS DONE BY PROCESS*'); for (const p of procs) L.push(`• ${p.name}: ${p.steps} step${p.steps === 1 ? '' : 's'}, ${kg(p.stepsKg)} kg`) }
  const sups = rep.bySupervisor.filter(s => s.steps > 0 || s.orders > 0)
  if (sups.length) { L.push('', '👷 *BY SUPERVISOR*')
    for (const s of sups) L.push(`• ${s.name}: ${[s.orders ? `${s.orders} order${s.orders === 1 ? '' : 's'} received` : '', s.steps ? `${s.steps} step${s.steps === 1 ? '' : 's'} done, ${kg(s.stepsKg)} kg` : ''].filter(Boolean).join(' · ')}`) }
  if (rep.issues.length) { L.push('', '⚠️ *FAULTY AND FOB RAISED*'); for (const i of rep.issues) L.push(`• ${i.kind} at ${i.process} — ${i.type}: ${i.n} (${kg(i.kg)} kg)`) }
  L.push('', '_Generated by DyeFlow ERP_')
  return L.join('\n')
}
