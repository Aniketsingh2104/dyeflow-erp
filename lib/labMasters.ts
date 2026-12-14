/**
 * lib/labMasters.ts — Branch & Unit Master reads (server only) and the party
 * name matching used by Lab → Indent and the Customer Master suggestions.
 */
import { dbSelect } from '@/lib/supabase'
import { labNoKey } from '@/lib/labNo'

export const cleanName = (v: any) => String(v ?? '').replace(/\s+/g, ' ').trim()
/** party match key: letters + digits only, upper-case ("Shree  Balaji-Tex." = "SHREEBALAJITEX") */
export const partyKey = (v: any) => labNoKey(cleanName(v))

export const noLabMasterTable = (e: string) => /lab_(units|branches|branch_members|designations)|party_suggestion|address|remarks/i.test(e) && /(does not exist|not find|schema cache)/i.test(e)
  ? 'Branch & Unit Master is not fully set up — run dyeflow-section30-lab-branch-unit-master.sql and dyeflow-section31-branch-details-designation-master.sql in Supabase.' : e

export async function loadLabMasters() {
  const [u, b, m, d] = await Promise.all([
    dbSelect<any>('lab_units', { order: 'sort_order.asc,name.asc' }, '*'),   // * = with head_name / head_email once section 34 has run
    dbSelect<any>('lab_branches', { order: 'sort_order.asc,name.asc' }, 'id,name,address,remarks,is_active,sort_order'),
    dbSelect<any>('lab_branch_members', { order: 'name.asc' }, 'id,branch_id,name,email,mobile,designation,is_active'),
    dbSelect<any>('lab_designations', { order: 'sort_order.asc,name.asc' }, 'id,name,is_active,sort_order'),
  ])
  const error = u.error || b.error || m.error || d.error
  const bName = new Map((b.data || []).map((x: any) => [x.id, x.name]))
  return {
    error: error ? noLabMasterTable(error) : null,
    units: u.data || [], branches: b.data || [], designations: d.data || [],
    members: (m.data || []).map((x: any) => ({ ...x, branch_name: bName.get(x.branch_id) || '' })),
  }
}

