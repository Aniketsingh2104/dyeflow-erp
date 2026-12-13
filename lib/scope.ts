/**
 * lib/scope.ts — "Data access" of a user (User Management): which Units,
 * Parties and Branches a login may see. Used by the server on every data
 * route (the browser never gets hidden rows) and by pages for the tag.
 *
 *   permissions.scope = { units: [], parties: [], branches: [] }
 *   - all three empty (or admin)  → Full access
 *   - a list with entries         → only those; an EMPTY list = all of that kind
 *   - lists combine with AND: Units [CKU] + Parties [SilverTRAQ] = SilverTRAQ's CKU data
 *
 * Lab data (indents / requests) has unit, party and branch.
 * Orders: the order's "Party" column holds the UNIT (CKU …) and "Sub Party"
 * the customer; orders have no branch, so a Branch-restricted user sees no
 * orders / batches at all.
 * (Old logins with Scope "Unit Only"/"Party Only" + the text boxes still work.)
 */
import { labNoKey } from '@/lib/labNo'

export interface DataScope { units: string[]; parties: string[]; branches: string[] }

const list = (v: any): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
  .map((x: any) => String(x ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean)
const low = (v: any) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
const pkey = (v: any) => labNoKey(String(v ?? '').replace(/\s+/g, ' ').trim())

/** the scope of a user row / session user; null = Full access */
export function scopeOf(u: { role?: string | null; permissions?: any; scope_mode?: string | null; scopeMode?: string | null; unit?: string | null; party?: string | null } | null | undefined): DataScope | null {
  if (!u || u.role === 'admin') return null
  const s = u.permissions?.scope
  let sc: DataScope
  if (s && typeof s === 'object') sc = { units: list(s.units), parties: list(s.parties), branches: list(s.branches) }
  else {
    const mode = u.scope_mode || u.scopeMode || 'all'
    sc = { units: mode === 'unit' || mode === 'unit_or_party' ? list(u.unit) : [], parties: mode === 'party' || mode === 'unit_or_party' ? list(u.party) : [], branches: [] }
  }
  return sc.units.length || sc.parties.length || sc.branches.length ? sc : null
}

const inUnits = (sc: DataScope, unit: any) => !sc.units.length || sc.units.some(u => low(u) === low(unit))
const inParties = (sc: DataScope, party: any) => !sc.parties.length || sc.parties.some(p => pkey(p) === pkey(party))
const inBranches = (sc: DataScope, branch: any) => !sc.branches.length || sc.branches.some(b => low(b) === low(branch))

/** a Lab indent / request (unit, party, branch) */
export function labVisible(sc: DataScope | null, row: { unit?: any; party?: any; branch?: any }): boolean {
  return !sc || (inUnits(sc, row.unit) && inParties(sc, row.party) && inBranches(sc, row.branch))
}
/** an order: Party column = unit, Sub Party = customer; no branch */
export function orderVisible(sc: DataScope | null, o: { party?: any; sub_party?: any } | null | undefined): boolean {
  if (!sc) return true
  if (sc.branches.length || !o) return false
  return inUnits(sc, o.party) && inParties(sc, o.sub_party)
}
/** a plain party name (Customer Master, Greige) */
export const partyVisible = (sc: DataScope | null, party: any) => !sc || (!sc.branches.length && !sc.units.length ? inParties(sc, party) : sc.parties.length ? inParties(sc, party) : true)

export function scopeLabel(sc: DataScope | null): string {
  if (!sc) return 'Full access'
  return [sc.units.length ? `Unit ${sc.units.join(', ')}` : '', sc.parties.length ? `Party ${sc.parties.join(', ')}` : '', sc.branches.length ? `Branch ${sc.branches.join(', ')}` : '']
    .filter(Boolean).join(' · ')
}
