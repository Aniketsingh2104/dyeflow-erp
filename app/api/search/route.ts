// GET /api/search?q=… — the 🔍 search box in the menu bar (Ctrl+K).
// Searched in the database (it used to read an old browser copy that is no
// longer filled, so it always found nothing). Staff only.
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect } from '@/lib/supabase'
import { labNoKey } from '@/lib/labNo'
import { visibleLab } from '@/lib/lab/server'

export async function GET(req: NextRequest) {
  const g = await guard(req, 'search', 'GET'); if (g.deny) return g.deny
  // characters that mean something inside a PostgREST filter are dropped
  const q = (new URL(req.url).searchParams.get('q') || '').replace(/[,()*"\\:%]/g, ' ').trim().slice(0, 40)
  if (q.length < 2) return NextResponse.json({ ok: true, data: { orders: [], batches: [], machines: [], supervisors: [], labRequests: [], labIndents: [] } })
  const like = `*${q}*`
  const orFields = ['order_number', 'party', 'article', 'color', 'challan_no', 'lot_no', 'lab_no']
    .map(f => `${f}.ilike.${like}`).join(',')

  const [o, b, m, s] = await Promise.all([
    dbSelect('orders', { or: `(${orFields})`, order: 'created_at.desc', limit: '8' },
      'id,order_number,party,article,color,qty_kg,status,supervisors(name)'),
    dbSelect('batches', { or: `(batch_id.ilike.${like},sub_prod_no.ilike.${like})`, order: 'created_at.desc', limit: '6' },
      'id,batch_id,sub_prod_no,kg,status,current_process,order_id'),
    dbSelect('machines', { name: `ilike.${like}`, order: 'name.asc', limit: '5' }, 'id,name,capacity,machine_type'),
    dbSelect('supervisors', { name: `ilike.${like}`, order: 'name.asc', limit: '5' }, 'id,name'),
  ])
  const err = o.error || b.error || m.error || s.error
  if (err) return NextResponse.json({ ok: false, error: err }, { status: 500 })

  // Lab (E4): request no, indent no, party, shade, chart no, Lab No → opens the request panel.
  // A unit / party / branch login finds only its own (lib/scope.ts).
  let labRequests: any[] = [], labIndents: any[] = []
  if (!g.user?.isParty) {
    const key = labNoKey(q)
    const rqOr = ['id', 'indent_id', 'party', 'shade_pantone', 'fms_data->>chartNumber', 'fms_data->>approvedLabNumber'].map(f => `${f}.ilike.${like}`).join(',')
    const [lr, li, ln] = await Promise.all([
      dbSelect<any>('lab_requests', { or: `(${rqOr})`, order: 'created_at.desc', limit: '10' }, 'id,indent_id,unit,party,quality,shade_pantone,confirmed,cancelled,fms_data'),
      dbSelect<any>('lab_indents', { or: `(id.ilike.${like},party_name.ilike.${like})`, order: 'created_at.desc', limit: '5' }, 'id,unit,party_name,quality,num_lab_dip,closed'),
      key.length >= 2 ? dbSelect<any>('lab_numbers', { lab_no_key: `ilike.*${key}*`, limit: '8' }, 'lab_no,request_id') : Promise.resolve({ data: [] as any[], error: null }),
    ])
    let rows: any[] = lr.data || []
    const viaNo = new Map((ln.data || []).map((x: any) => [x.request_id, x.lab_no]))     // lab_numbers: section 35 (nothing before it)
    const more = [...viaNo.keys()].filter(id => !rows.some(r => r.id === id))
    if (more.length) {
      const { data } = await dbSelect<any>('lab_requests', { id: `in.(${more.map(x => `"${String(x).replace(/"/g, '')}"`).join(',')})` }, 'id,indent_id,unit,party,quality,shade_pantone,confirmed,cancelled,fms_data')
      rows = [...rows, ...(data || [])]
    }
    const vis = await visibleLab(g.user?.scope || null)
    labRequests = rows.filter(r => !vis || vis.reqOk(r)).slice(0, 10).map(r => ({ id: r.id, indent_id: r.indent_id, unit: r.unit, party: r.party, quality: r.quality, shade: r.shade_pantone,
      labNo: viaNo.get(r.id) || r.fms_data?.approvedLabNumber || (r.fms_data?.labNumbers || []).join(', ') || null, chart: r.fms_data?.chartNumber || null,
      stage: r.cancelled ? 'cancelled' : r.fms_data?.labDecision || (r.fms_data?.firstSubmissionAt ? 'submitted' : r.confirmed ? 'in Lab FMS' : 'Lab Requested') }))
    labIndents = (li.data || []).filter((i: any) => !vis || vis.indents.has(i.id))
  }
  return NextResponse.json({ ok: true, data: { orders: o.data || [], batches: b.data || [], machines: m.data || [], supervisors: s.data || [], labRequests, labIndents } })
}
