/**
 * lib/holdCheck.ts — an order on hold is locked: its batches can't be marked
 * Done / Faulty / FOB on the FMS sheets, and their Faulty / FOB / Repairing
 * records can't be moved on (Mark OK, Approved, Reprocess, Split) until the
 * order is released. '' = not held, else the message to show.
 */
import { dbSelect } from '@/lib/supabase'
import { dateColFor, canonicalCode } from '@/lib/processCodes'

export async function heldBatchMsg(batchId: string | null | undefined): Promise<string> {
  if (!batchId) return ''
  const { data: bs } = await dbSelect('batches', { id: `eq.${batchId}`, limit: '1' }, 'batch_id,status,order_id')
  const b: any = bs?.[0]
  if (!b) return ''
  if (b.status === 'hold') return `${b.batch_id} is on hold — release it first.`
  if (!b.order_id) return ''
  const { data: os } = await dbSelect('orders', { id: `eq.${b.order_id}`, limit: '1' }, 'order_number,status')
  return os?.[0]?.status === 'hold' ? `${b.batch_id} is on hold — release order ${os[0].order_number} first.` : ''
}

/** the same, starting from a faulty / FOB / repairing record */
export async function heldRecordMsg(table: 'faulty_records' | 'fob_records' | 'repairing_orders', id: string | null | undefined): Promise<string> {
  if (!id) return ''
  const { data } = await dbSelect(table, { id: `eq.${id}`, limit: '1' }, 'batch_id')
  return heldBatchMsg((data as any[])?.[0]?.batch_id)
}

/**
 * A batch can be marked Done / Faulty / FOB at a step only when the Date
 * Calculator has given that step a planned date. '' = fine, else the message.
 */
export async function noDateMsg(batchId: string | null | undefined, code: string): Promise<string> {
  const col = dateColFor(canonicalCode(code))
  if (!batchId || !col) return ''
  const { data, error } = await dbSelect('batch_date_plans', { batch_id: `eq.${batchId}`, limit: '1' }, `batch_id_str,${col}`)
  if (error) return ''
  if ((data as any[])?.[0]?.[col]) return ''
  const { data: bs } = await dbSelect('batches', { id: `eq.${batchId}`, limit: '1' }, 'batch_id')
  return `${(bs as any[])?.[0]?.batch_id || 'This batch'} has no planned date for ${canonicalCode(code)} — generate its dates in the Date Calculator first.`
}

/** hold, then planned date — the checks before Done / Faulty / FOB on a sheet */
export async function sheetLockMsg(batchId: string, code: string): Promise<string> {
  return (await heldBatchMsg(batchId)) || (await noDateMsg(batchId, code))
}
