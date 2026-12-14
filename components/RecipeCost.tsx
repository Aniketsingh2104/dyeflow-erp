'use client'
// Recipe costing (C2): what one kg of fabric costs in colours + chemicals.
//   %    (on fabric weight)   cost/kg = qty ÷ 100 × rate
//   g/L  (in the dye bath)    cost/kg = qty × liquor ratio ÷ 1000 × rate
// rate = Colour & Chemical Master → Rate, ₹ per kg.
// Each recipe line has a Unit. Not chosen → written in the qty ("5 g/l", "2%"),
// else from the master's Type: Colour → %, Auxiliary → g/L, no type → %.
// A line without a rate in the master shows "rate missing" and the total is
// marked incomplete (never counted as ₹ 0). Shown only to users who have
// "Lab — see recipe cost" (/lab/cost) in User Management, or an admin.
import { usePermission } from '@/lib/permissions'

export type CostUnit = '%' | 'g/L'
export const COST_UNITS: CostUnit[] = ['%', 'g/L']
const key = (v: any) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
export const chemOf = (name: string, chemicals: any[]) => { const k = key(name); return k ? chemicals.find(c => key(c.name) === k) || null : null }
/** the unit a line is counted in, and where it came from */
export function unitOf(line: { name?: string; qty?: string; unit?: string }, chemicals: any[]): { unit: CostUnit; from: 'line' | 'qty' | 'master' } {
  if (line.unit === '%' || line.unit === 'g/L') return { unit: line.unit, from: 'line' }
  const q = String(line.qty || '').toLowerCase()
  if (/g\s*\/\s*l|gpl|gm\s*\/\s*l/.test(q)) return { unit: 'g/L', from: 'qty' }
  if (/%/.test(q)) return { unit: '%', from: 'qty' }
  const c = chemOf(String(line.name || ''), chemicals)
  return { unit: String(c?.type || '').toLowerCase() === 'auxiliary' ? 'g/L' : '%', from: 'master' }
}
export const qtyNum = (q: any) => { const m = /-?\d+(\.\d+)?|\.\d+/.exec(String(q ?? '').replace(/,/g, '.')); return m ? parseFloat(m[0]) : NaN }

export function costRecipe(recipe: any[], chemicals: any[], liquorRatio: number) {
  let total = 0, complete = true
  const lines = (recipe || []).filter(l => String(l?.name || '').trim()).map(l => {
    const c = chemOf(l.name, chemicals)
    const { unit, from } = unitOf(l, chemicals)
    const rate = parseFloat(c?.rate)
    const qty = qtyNum(l.qty)
    let cost: number | null = null, problem = ''
    if (!c) problem = 'not in master'
    else if (!(rate > 0)) problem = 'rate missing'
    else if (!isFinite(qty)) problem = 'qty is not a number'
    else cost = unit === '%' ? qty / 100 * rate : qty * liquorRatio / 1000 * rate
    if (cost === null) complete = false; else total += cost
    return { name: l.name, qty: l.qty, qtyNum: qty, unit, unitFrom: from, rate: rate > 0 ? rate : null, type: c?.type || null, cost, problem }
  })
  return { lines, total, complete }
}

const rs = (n: number) => `₹ ${n.toFixed(2)}`
export function useCanSeeCost() { const p = usePermission('/lab/cost'); return p.isAdmin || p.canView }

/** the cost table under a recipe (nothing for users without the permission) */
export default function RecipeCost({ recipe, chemicals, liquorRatio, compact }: { recipe: any[]; chemicals: any[]; liquorRatio: number; compact?: boolean }) {
  const can = useCanSeeCost()
  if (!can || !(recipe || []).some(l => String(l?.name || '').trim())) return null
  const c = costRecipe(recipe, chemicals, liquorRatio)
  if (compact) return <span title={c.complete ? `Cost per kg of fabric at 1 : ${liquorRatio}` : 'Incomplete — some lines have no rate (see the recipe)'}
    style={{ fontWeight: 700, color: c.complete ? 'var(--text-primary)' : '#B45309' }}>{rs(c.total)}{c.complete ? '' : ' +?'}</span>
  const td: React.CSSProperties = { padding: '4px 6px', fontSize: 11, borderBottom: '1px solid var(--border-light)' }
  return (
    <div style={{ marginTop: 10, border: '1px solid var(--border-light)', borderRadius: 8, overflow: 'hidden' }}>
      <div style={{ padding: '6px 8px', background: 'var(--bg-secondary)', fontSize: 11, fontWeight: 700, display: 'flex' }}>
        <span>Cost per kg of fabric</span><span style={{ marginLeft: 'auto', color: 'var(--text-tertiary)', fontWeight: 500 }}>liquor ratio 1 : {liquorRatio} · rates from Colour &amp; Chemical Master</span>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}><tbody>
        {c.lines.map((l, i) => <tr key={i}>
          <td style={td}>{l.name}</td><td style={td}>{l.qty} {l.unit}{l.unitFrom === 'master' ? <span style={{ color: 'var(--text-tertiary)' }} title={`from the master's Type (${l.type || 'none'})`}> ·auto</span> : null}</td>
          <td style={td}>{l.rate !== null ? `₹${l.rate}/kg` : ''}</td>
          <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: l.problem ? '#B45309' : undefined }}>{l.cost !== null ? rs(l.cost) : l.problem}</td>
        </tr>)}
        <tr><td colSpan={3} style={{ ...td, fontWeight: 800 }}>Total{c.complete ? '' : ' (incomplete)'}</td><td style={{ ...td, textAlign: 'right', fontWeight: 800, color: c.complete ? undefined : '#B45309' }}>{rs(c.total)}{c.complete ? '' : ' +?'}</td></tr>
      </tbody></table>
    </div>
  )
}
