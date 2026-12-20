import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, dbSelectAll, dbUpsert, dbDelete, sb } from '@/lib/supabase'
import { lastByKey } from '@/lib/dedupe'
import { computeFutureRequirement } from '@/lib/futureRequirement'
import { imsSettingsFrom } from '@/lib/imsCalc'

// ── app/api/colour-store ── Colour Store IMS ─────────────────────────────
// GET  -> { chemicals: colour_chemicals[], stock: colour_store_stock[], future }
//         future = Future Requirement per chemical (lib/futureRequirement.ts)
//         (client computes "latest per name" from the stock array — kept
//         simple since history matters too, not just the latest snapshot)
// POST { action: 'upload_stock', stockDate, rows: [{name, group, qty, rate}] }
//   -> All-or-nothing: every name in the file must already exist in the
//      Colour Chemical Master, checked BEFORE anything is saved. If even one
//      name doesn't match, nothing is saved and the response lists exactly
//      which names are missing (ok:false, error:'not_in_master', unmatched:[]).
//      Add the missing item(s) to the master, then re-upload.
//   -> On success: upserts one row per name for that date (name+stock_date
//      is unique, so re-uploading the same date corrects rather than
//      duplicates). qty is stored exactly as uploaded (grams, from the real
//      report format — Balance Qty column) — conversion to Kg happens at
//      display time only.

export async function GET(req: NextRequest) {
  { const g = await guard(req, 'colour-store', 'GET'); if (g.deny) return g.deny }
  const [chemRes, stockRes] = await Promise.all([
    dbSelect('colour_chemicals', { order: 'name.asc', limit: '5000' }, 'id,name,type,rate,lead_time,safety_factor,avg_daily_consumption,created_at,supplier,consumable_type')
      .then(r => r.error   // e.g. before dyeflow-section51-ims.sql (no supplier / consumable_type yet)
        ? dbSelect('colour_chemicals', { order: 'name.asc', limit: '5000' }, 'id,name,type,rate,lead_time,safety_factor,avg_daily_consumption,created_at') : r),
    dbSelectAll('colour_store_stock', { order: 'stock_date.desc' }, 'id,chemical_id,name,group_name,stock_qty,stock_date,rate,created_at'),
  ])
  if (chemRes.error) return NextResponse.json({ ok: false, error: chemRes.error }, { status: 500 })
  if (stockRes.error) return NextResponse.json({ ok: false, error: stockRes.error }, { status: 500 })
  const { data: st } = await dbSelect<any>('settings', { key: 'eq.ims', limit: '1' }, 'value')
  // Bought in excess — explained purchases (dyeflow-section52-ims-excess.sql; empty before it is run)
  const { data: excessNotes } = await dbSelect<any>('colour_store_excess_notes', { order: 'stock_date.desc', limit: '5000' }, 'chemical_id,stock_date,reason,remark,noted_by,noted_at')
  // Future Requirement per chemical from recipes × open dyeing orders (lib/futureRequirement.ts)
  let future = null
  try { future = await computeFutureRequirement((chemRes.data || []).map((c: any) => c.name)) } catch (e) { console.error('[colour-store] future requirement:', e) }
  return NextResponse.json({ ok: true, chemicals: chemRes.data || [], stock: stockRes.data || [], future, settings: imsSettingsFrom(st?.[0]?.value), excessNotes: excessNotes || [] })
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const g = await guard(req, 'colour-store', (body as any)?.action); if (g.deny) return g.deny
  const { action } = body

  // Bought in excess → explain one purchase (item + upload day); reason null = remove the explanation
  if (action === 'excess_note') {
    const { chemicalId, stockDate, reason, remark } = body
    if (!chemicalId || !/^\d{4}-\d{2}-\d{2}$/.test(String(stockDate || ''))) return NextResponse.json({ ok: false, error: 'chemicalId and stockDate required' }, { status: 400 })
    if (!reason) {
      const { error } = await dbDelete('colour_store_excess_notes', { chemical_id: chemicalId, stock_date: stockDate })
      if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
      return NextResponse.json({ ok: true })
    }
    if (!['return', 'order', 'deal', 'other'].includes(reason)) return NextResponse.json({ ok: false, error: 'Unknown reason' }, { status: 400 })
    const text = String(remark ?? '').trim().slice(0, 500)
    if (reason === 'other' && !text) return NextResponse.json({ ok: false, error: 'Write a remark for "Other".' }, { status: 400 })
    const { error } = await dbUpsert('colour_store_excess_notes', { chemical_id: chemicalId, stock_date: stockDate, reason, remark: text || null,
      noted_by: g.user?.username || null, noted_at: new Date().toISOString() }, 'chemical_id,stock_date')
    if (error) return NextResponse.json({ ok: false, error: /colour_store_excess_notes|relation|does not exist/i.test(error) ? 'Run dyeflow-section52-ims-excess.sql in Supabase first.' : error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  if (action === 'upload_stock') {
    const { stockDate, rows } = body
    if (!stockDate) return NextResponse.json({ ok: false, error: 'stockDate required' }, { status: 400 })
    if (!Array.isArray(rows) || rows.length === 0) return NextResponse.json({ ok: false, error: 'rows[] required' }, { status: 400 })

    // Resolve each row's name against the colour_chemicals master (case-
    // insensitive, trimmed) so chemical_id links correctly when it matches.
    const { data: chemicals } = await dbSelect('colour_chemicals', { limit: '5000' }, 'id,name')
    const byNameLower: Record<string, string> = {}
    for (const c of (chemicals || []) as any[]) byNameLower[String(c.name).trim().toLowerCase()] = c.id

    const cleanedRows = rows
      .map((r: any) => ({ name: String(r.name || '').trim(), group: r.group, qty: r.qty, rate: r.rate }))
      .filter((r: any) => r.name)

    // Validate EVERY name before saving ANYTHING.
    const unmatchedNames = Array.from(new Set(
      cleanedRows.filter((r: any) => !byNameLower[r.name.toLowerCase()]).map((r: any) => r.name)
    ))
    if (unmatchedNames.length > 0) {
      return NextResponse.json({
        ok: false,
        error: 'not_in_master',
        unmatched: unmatchedNames,
        message: `${unmatchedNames.length} item(s) in this file are not in the Colour Chemical Master. Nothing was saved. Add them to the master first, then re-upload.`,
      }, { status: 400 })
    }

    const upsertRows = cleanedRows.map((r: any) => ({
      chemical_id: byNameLower[r.name.toLowerCase()],
      name: r.name,
      group_name: r.group ? String(r.group).trim() : null,
      stock_qty: parseFloat(r.qty) || 0,
      rate: r.rate != null && r.rate !== '' ? parseFloat(r.rate) : null,
      stock_date: stockDate,
    }))

    const { error } = await sb('/colour_store_stock?on_conflict=name,stock_date', {
      method: 'POST',
      body: JSON.stringify(lastByKey(upsertRows, 'name', 'stock_date')),
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })

    return NextResponse.json({ ok: true, saved: upsertRows.length })
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
