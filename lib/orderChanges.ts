// Order Changes (section38): one line per changed field of an order after it
// was made — old → new, who (user name + id), made by the unit (accepted on
// Pending Approvals) or by the office (Orders page, bulk edit, AI assistant,
// Hold / Release, Date Calculator → Delivery date).
// The order sheet reads these to colour the changed cells (1 / 2 / 3+ changes).
// Writing a change line never blocks the change itself.
import { dbSelect, sb } from '@/lib/supabase'

/** order columns a unit / the office can change, with their names on screen */
export const CHANGE_LABELS: Record<string, string> = {
  party: 'Party', sub_party: 'Sub Party', sales_person: 'Sales person', article: 'Article', blend: 'Blend',
  width: 'Width', gsm: 'GSM', color: 'Colour', lab_no: 'Lab No', lot_no: 'Lot No', challan_no: 'Challan No',
  qty_kg: 'Qty (kg)', qty_mtr: 'Qty (Mtr)', no_of_taka: 'Taka', type_of_finish: 'Finish',
  type_of_packing: 'Packing', remarks: 'Remarks', hold: 'Hold', delivery: 'Delivery date',
  first_batch: '1st batch', first_batch_needed: 'Needs 1st batch approval', cancel: 'Cancelled', supervisor: 'Supervisor', route: 'Route & machines', restart: 'Started again',
}
/** the order columns that are also columns of the order sheet (kept the same on both) */
export const SHEET_FIELDS = ['party', 'sub_party', 'sales_person', 'article', 'blend', 'width', 'gsm', 'color', 'lab_no',
  'lot_no', 'challan_no', 'qty_kg', 'qty_mtr', 'no_of_taka', 'type_of_finish', 'type_of_packing', 'remarks']

/** empty, null and 0 count as the same; 368 and "368.00" too */
export const normVal = (x: any) => (x === null || x === undefined || String(x).trim() === '' ? ''
  : !isNaN(Number(x)) ? (Number(x) === 0 ? '' : String(Number(x))) : String(x).trim())

export interface Who { username?: string | null; id?: string | null }
export interface ChangeLine {
  order_id?: string | null; order_number: string; field: string; old_value: any; new_value: any
  source: 'unit' | 'office'; changed_by?: string | null; changed_by_id?: string | null
  approved_by?: string | null; sheet_row_id?: string | null; note?: string | null
}

/** fields of `after` that differ from `before` (only the tracked sheet fields) */
export function diffFields(before: Record<string, any>, after: Record<string, any>): { field: string; old: any; now: any }[] {
  const out: { field: string; old: any; now: any }[] = []
  for (const f of SHEET_FIELDS) {
    if (!(f in after)) continue
    if (normVal(before?.[f]) !== normVal(after[f])) out.push({ field: f, old: before?.[f] ?? '', now: after[f] ?? '' })
  }
  return out
}

const txt = (v: any) => (v === null || v === undefined ? null : String(v).slice(0, 500))

export async function logOrderChanges(lines: ChangeLine[]): Promise<void> {
  if (!lines.length) return
  try {
    await sb('/order_changes', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(lines.map(l => ({
        order_id: l.order_id || null, order_number: l.order_number, field: l.field, label: CHANGE_LABELS[l.field] || l.field,
        old_value: txt(l.old_value), new_value: txt(l.new_value), source: l.source,
        changed_by: l.changed_by || null, changed_by_id: l.changed_by_id || null, approved_by: l.approved_by || null,
        sheet_row_id: l.sheet_row_id || null, note: l.note || null,
      }))),
    })
  } catch { /* the change itself is saved — the history line is best effort */ }
}

/** "On hold — reason" / "Running" */
export const holdText = (status: any, reason: any) => (status === 'hold' ? `On hold${reason ? ` — ${String(reason).trim()}` : ''}` : 'Running')

/**
 * The office changed an order → its order-sheet row shows the same values.
 * A field the unit is changing right now (Ask to change) keeps the unit's new
 * value in the cell; its "original" becomes the office's value, so Cancel /
 * Withdraw / Reject put the order's real value back.
 */
export async function syncSheetRow(orderNumber: string, changed: Record<string, any>): Promise<void> {
  const fields = Object.keys(changed).filter(f => SHEET_FIELDS.includes(f))
  if (!orderNumber || !fields.length) return
  try {
    const { data } = await dbSelect<any>('order_sheet_rows', { order_number: `eq.${orderNumber}`, limit: '5' }, 'id,request_edit,approval_status,edit_history')
    for (const row of data || []) {
      const mid = row.request_edit === true || row.approval_status === 'edit-request'
      const hist: Record<string, any> = { ...(row.edit_history && typeof row.edit_history === 'object' ? row.edit_history : {}) }
      const patch: Record<string, any> = {}
      for (const f of fields) {
        const idx = String(SHEET_FIELDS.indexOf(f) + 2)   // the sheet's column index (edit history key)
        if (mid && idx in hist) hist[idx] = changed[f] ?? ''
        else patch[f] = changed[f] ?? null
      }
      if (mid) patch.edit_history = hist
      patch.updated_at = new Date().toISOString()
      await sb('/order_sheet_rows', { method: 'PATCH', params: { id: `eq.${row.id}` }, body: JSON.stringify(patch), headers: { Prefer: 'return=minimal' } })
    }
  } catch { /* the order is saved; the sheet shows it after the next change */ }
}
