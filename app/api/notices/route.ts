// GET /api/notices — the 🔔 bell in the menu bar: a short list of things that
// need attention, worked out from the database (the bell used to read an old
// browser copy that is no longer filled, so it always said "All clear").
import { NextRequest, NextResponse } from 'next/server'
import { guard, hasPage, isSheetOffice } from '@/lib/access'
import { LEAVE_APPROVE_PAGE } from '@/lib/leaveCover'
import { dbSelect, dbSelectAll } from '@/lib/supabase'
import { todayIST } from '@/lib/istDate'
import { labVisible } from '@/lib/scope'

interface Notice { id: string; type: string; title: string; body: string; link: string; urgent: boolean }

export async function GET(req: NextRequest) {
  const g = await guard(req, 'notices', 'GET'); if (g.deny) return g.deny
  const me = g.user
  // a party login (order sheet only): what the office did with its rows in the last 3 days
  if (me?.isParty) return NextResponse.json({ ok: true, data: await sheetNotices(me.allowedSheets) })
  // a restricted login (unit / party / branch) gets no factory-wide items —
  // only its own Lab items and its leave
  const factory = !me?.scope
  const none = Promise.resolve({ data: [] as any[], error: null as string | null })
  const [oRes, bRes, mRes, fRes, rRes] = !factory ? [await none, await none, await none, await none, await none] : await Promise.all([
    dbSelectAll<any>('orders', { status: 'neq.done', order: 'created_at.asc' },
      'id,order_number,status,planned_dates,delivery_date,supervisor_id,supervisors(name)'),
    dbSelectAll<any>('batches', { status: 'not.in.(done,written-off,reprocessed)', order: 'created_at.asc' }, 'id,machine_id,kg'),
    dbSelect<any>('machines', { order: 'name.asc' }, 'id,name,capacity,is_active'),
    dbSelect<any>('faulty_records', { status: 'eq.open', order: 'created_at.desc', limit: '200' }, 'id,order_number'),
    dbSelect<any>('repairing_orders', { status: 'eq.pending', order: 'created_at.desc', limit: '200' }, 'id,batch_id'),
  ])
  const err = oRes.error || bRes.error || mRes.error || fRes.error || rRes.error
  if (err) return NextResponse.json({ ok: false, error: err }, { status: 500 })

  const today = todayIST()
  const orders = oRes.data || []
  const notes: Notice[] = []
  const list = (xs: string[], n = 3) => xs.slice(0, n).join(', ') + (xs.length > n ? ` +${xs.length - n} more` : '')

  // ① overdue: dispatch / delivery date before today (IST), not done / new / on hold
  const overdue = orders.filter((o: any) => {
    if (['new', 'hold'].includes(o.status)) return false
    const d = String(o.delivery_date || o.planned_dates?.Dispatch || '').slice(0, 10)
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && d < today
  })
  if (overdue.length) notes.push({ id: 'overdue', type: 'overdue', urgent: true,
    title: `${overdue.length} Overdue Order${overdue.length > 1 ? 's' : ''}`,
    body: list(overdue.map((o: any) => o.order_number)), link: '/delivery' })

  // ② machines at ≥ 80 % of capacity (unfinished batches on them)
  const load: Record<string, number> = {}
  for (const b of bRes.data || []) if (b.machine_id) load[b.machine_id] = (load[b.machine_id] || 0) + (parseFloat(b.kg) || 0)
  for (const m of mRes.data || []) {
    const cap = parseFloat(m.capacity) || 0
    if (!cap || m.is_active === false) continue
    const pct = Math.round(((load[m.id] || 0) / cap) * 100)
    if (pct >= 80) notes.push({ id: `cap-${m.id}`, type: 'capacity', urgent: pct >= 95,
      title: `${m.name} at ${pct}% capacity`, body: `${Math.round(load[m.id] || 0)} / ${cap} Kg waiting or running`,
      link: `/machines/${m.id}` })
  }

  // ③ open faulty records
  const openFaulty = fRes.data || []
  if (openFaulty.length) notes.push({ id: 'faulty', type: 'faulty', urgent: true,
    title: `${openFaulty.length} Open Faulty Record${openFaulty.length > 1 ? 's' : ''}`,
    body: list(openFaulty.map((r: any) => r.order_number || '—'), 2), link: '/faulty' })

  // ④ supervisor inbox ≥ 5 (assigned, route not confirmed yet)
  const inbox: Record<string, { name: string; n: number }> = {}
  for (const o of orders) if (o.status === 'assigned' && o.supervisor_id) {
    const k = o.supervisor_id
    inbox[k] = inbox[k] || { name: o.supervisors?.name || 'Supervisor', n: 0 }
    inbox[k].n++
  }
  for (const [id, v] of Object.entries(inbox)) if (v.n >= 5) notes.push({ id: `inbox-${id}`, type: 'inbox',
    urgent: v.n >= 10, title: `${v.name} — ${v.n} orders in inbox`, body: 'Routes still to be confirmed',
    link: `/supervisor/${encodeURIComponent(id)}` })

  // ⑤ orders on hold
  const held = orders.filter((o: any) => o.status === 'hold')
  if (held.length) notes.push({ id: 'hold', type: 'hold', urgent: false,
    title: `${held.length} Order${held.length > 1 ? 's' : ''} on Hold`, body: list(held.map((o: any) => o.order_number)), link: '/orders' })

  // ⑥ repairs waiting to be split
  const repairs = rRes.data || []
  if (repairs.length) notes.push({ id: 'repair', type: 'repair', urgent: false,
    title: `${repairs.length} Repairing Order${repairs.length > 1 ? 's' : ''} Pending`, body: 'Waiting to be split / assigned', link: '/repairing-order' })

  // ⑦ Leave Requests: covering today · waiting for approval · my request decided (last 2 days)
  if (me && !me.isParty) {
    for (const c of me.covering || []) notes.push({ id: `cover-${c.leave_id}`, type: 'leave', urgent: false,
      title: `You are covering ${c.username} (till ${c.to_date.split('-').reverse().join('/')})`,
      body: `${c.pages.length} page${c.pages.length === 1 ? '' : 's'} added to your menu for these days`, link: '/leave' })
    if (me.isAdmin || hasPage({ ...me, pages: me.ownPages }, [LEAVE_APPROVE_PAGE + '$'], 'edit')) {
      const { data: pend } = await dbSelect<any>('leave_requests', { status: 'eq.pending', limit: '100' }, 'id,username')
      if (pend?.length) notes.push({ id: 'leave-pending', type: 'leave', urgent: false,
        title: `${pend.length} Leave Request${pend.length > 1 ? 's' : ''} to approve`, body: list(pend.map((r: any) => r.username)), link: '/leave' })
    }
    // Lab issue replies waiting for Lab (unit / branch answered) — for Lab users
    const isLabUser = me.isAdmin || (!me.scope && hasPage(me, ['/lab'], 'edit'))
    if (isLabUser) {
      const { data: rep } = await dbSelect<any>('lab_issues', { status: 'eq.replied', solved: 'not.is.true', order: 'last_message_at.desc', limit: '50' }, 'id,request_id,last_message_by')
      // nightly data health check (admin): problems found
      if (me.isAdmin) {
        const { data: hl } = await dbSelect<any>('settings', { key: 'eq.lab_health', limit: '1' }, 'value')
        const hp = hl?.[0]?.value?.problems || []
        if (hp.length) notes.push({ id: `lab-health-${hl[0].value.at}`, type: 'lab', urgent: true,
          title: `⚠ Data health: ${hp.reduce((s: number, p: any) => s + (p.items?.length || 0), 0)} problem(s) in Lab`,
          body: list(hp.map((p: any) => `${p.title} (${p.items?.length || 0})`), 2), link: '/setup/data-health' })
      }
      // requests cancelled by a unit / Lab user that Lab has not marked Seen yet
      const { data: canc } = await dbSelect<any>('lab_requests', { cancelled: 'is.true', cancel_seen_at: 'is.null', order: 'cancelled_at.desc', limit: '50' }, 'id,cancel_reason,cancelled_by')
      if (canc?.length) notes.push({ id: `lab-cancelled-${canc.length}-${canc[0].id}`, type: 'lab', urgent: true,
        title: `${canc.length} Lab request${canc.length > 1 ? 's' : ''} cancelled — check`,
        body: list(canc.map((r: any) => `${r.id} (${r.cancel_reason || ''}${r.cancelled_by ? ', ' + r.cancelled_by : ''})`), 2), link: '/lab/requested' })
      if (rep?.length) notes.push({ id: 'lab-issue-replied', type: 'lab', urgent: false,
        title: `${rep.length} Lab issue${rep.length > 1 ? 's' : ''} replied — check`,
        body: list(rep.map((r: any) => `${r.request_id}${r.last_message_by ? ' (' + r.last_message_by + ')' : ''}`), 2), link: '/lab/with-issue' })
    }
    const since = new Date(Date.now() - 2 * 86400_000).toISOString()
    const { data: mine } = await dbSelect<any>('leave_requests',
      { user_id: `eq.${me.id}`, status: 'in.(approved,rejected)', decided_at: `gte.${since}`, limit: '5' }, 'id,status,from_date,to_date,cover_username')
    for (const r of mine || []) notes.push({ id: `leave-${r.id}-${r.status}`, type: 'leave', urgent: r.status === 'rejected',
      title: `Your leave ${r.from_date.split('-').reverse().join('/')} – ${r.to_date.split('-').reverse().join('/')} was ${r.status}`,
      body: r.status === 'approved' ? `Cover: ${r.cover_username}` : 'See the note on Leave Requests', link: '/leave' })
  }

  // ⑧ unit / branch logins: their own Lab requests — issues waiting for their
  // reply, Lab's answers, and approve / reject of the last 3 days
  if (me?.scope && !me.isParty) {
    try { notes.push(...await unitLabNotices(me.scope, list)) } catch { /* the bell must still open */ }
  }

  // order-sheet rows sent by the units, waiting for the office (Pending Approvals)
  if (me && isSheetOffice(me)) {
    const { data: wait } = await dbSelect<any>('order_sheet_rows', { approval_status: 'in.(pending,edit-request)', limit: '500' }, 'id,approval_status')
    const n = (wait || []).filter((r: any) => r.approval_status === 'pending').length, e = (wait || []).length - n
    if (n || e) notes.push({ id: 'sheet-pending', type: 'inbox', urgent: false,
      title: [n ? `${n} order row${n > 1 ? 's' : ''} to approve` : '', e ? `${e} change${e > 1 ? 's' : ''} to check` : ''].filter(Boolean).join(' · '),
      body: 'Sent from the order sheets', link: '/pending-approvals' })
  }
  return NextResponse.json({ ok: true, data: notes })
}

/** A party's bell: rows of its sheets the office approved / returned / decided a change on (last 3 days). */
async function sheetNotices(sheets: string[]): Promise<Notice[]> {
  if (!sheets.length) return []
  const since = new Date(Date.now() - 3 * 86400000).toISOString()
  const { data } = await dbSelect<any>('order_sheet_rows', {
    sheet_id: `in.(${sheets.map(s => `"${s.replace(/"/g, '')}"`).join(',')})`, received_at: `gte.${since}`,
    approval_status: 'in.(approved,edit-accepted,rejected)', order: 'received_at.desc', limit: '50' },
    'id,sheet_id,row_index,approval_status,order_number,rejection_reason,sub_party,article,received_at')
  return (data || []).map((r: any) => {
    const what = [r.sub_party, r.article].filter(Boolean).join(' · ')
    const link = `/sheet?id=${encodeURIComponent(r.sheet_id)}`
    if (r.approval_status === 'rejected')
      return { id: `sheet-${r.id}`, type: 'hold', urgent: true, title: `Row ${r.row_index + 1} returned by the office`, body: [r.rejection_reason, what].filter(Boolean).join(' — '), link }
    if (r.approval_status === 'edit-accepted')
      return { id: `sheet-${r.id}`, type: 'inbox', urgent: false, title: `Change on ${r.order_number} accepted`, body: what, link }
    if (r.rejection_reason)
      return { id: `sheet-${r.id}`, type: 'hold', urgent: false, title: `Change on ${r.order_number} not accepted`, body: [r.rejection_reason, what].filter(Boolean).join(' — '), link }
    return { id: `sheet-${r.id}`, type: 'inbox', urgent: false, title: `Order ${r.order_number} made (row ${r.row_index + 1})`, body: what, link }
  })
}

async function unitLabNotices(sc: any, list: (xs: string[], n?: number) => string): Promise<Notice[]> {
  const out: Notice[] = []
  const since = new Date(Date.now() - 3 * 86400_000).toISOString()
  const [iRes, dRes] = await Promise.all([
    dbSelectAll<any>('lab_issues', { solved: 'not.is.true', status: 'eq.open', order: 'created_at.desc' }, 'id,request_id,created_at,last_message_at'),
    dbSelect<any>('lab_requests', { 'fms_data->>labDecisionAt': `gte.${since}`, order: 'created_at.desc', limit: '200' }, 'id,indent_id,unit,party,fms_data'),
  ])
  const issues = iRes.data || [], decided = dRes.data || []
  const reqIds = [...new Set(issues.map((i: any) => String(i.request_id)))]
  const { data: reqs } = reqIds.length
    ? await dbSelect<any>('lab_requests', { id: `in.(${reqIds.map(x => `"${x.replace(/"/g, '')}"`).join(',')})` }, 'id,indent_id,unit,party')
    : { data: [] as any[] }
  const all = [...(reqs || []), ...decided]
  const indIds = [...new Set(all.map((r: any) => r.indent_id).filter(Boolean))]
  const { data: inds } = indIds.length
    ? await dbSelect<any>('lab_indents', { id: `in.(${indIds.map((x: string) => `"${x.replace(/"/g, '')}"`).join(',')})` }, 'id,unit,party_name,branch')
    : { data: [] as any[] }
  const ind = new Map((inds || []).map((i: any) => [i.id, i]))
  const mine = (r: any) => { const i: any = r?.indent_id ? ind.get(r.indent_id) : null
    return !!r && (i ? labVisible(sc, { unit: i.unit, party: i.party_name, branch: i.branch }) : (!sc.branches?.length && labVisible(sc, { unit: r.unit, party: r.party }))) }
  const reqMap = new Map((reqs || []).map((r: any) => [r.id, r]))
  const myIssues = issues.filter((i: any) => mine(reqMap.get(i.request_id)))

  // Lab answered on an issue the unit had replied to → open again, waiting for the unit
  let answered = new Set<string>()
  if (myIssues.length) {
    const { data: msgs } = await dbSelect<any>('lab_issue_messages', { issue_id: `in.(${myIssues.map((i: any) => `"${i.id}"`).join(',')})`, author_kind: 'neq.lab' }, 'issue_id')
    answered = new Set((msgs || []).map((m: any) => m.issue_id))
  }
  const fresh = myIssues.filter((i: any) => !answered.has(i.id))
  const again = myIssues.filter((i: any) => answered.has(i.id))
  if (fresh.length) out.push({ id: `lab-issue-new-${fresh.length}-${fresh[0].id}`, type: 'lab', urgent: true,
    title: fresh.length === 1 ? `Issue raised on ${fresh[0].request_id} — reply needed` : `${fresh.length} Lab issues raised — reply needed`,
    body: list(fresh.map((i: any) => `${i.request_id} (${i.id})`), 2), link: '/lab/with-issue' })
  if (again.length) out.push({ id: `lab-issue-again-${again.length}-${again[0].id}`, type: 'lab', urgent: false,
    title: again.length === 1 ? `Lab replied on ${again[0].id} (${again[0].request_id})` : `Lab replied on ${again.length} issues`,
    body: again.length === 1 ? 'Your answer is needed' : list(again.map((i: any) => `${i.id} (${i.request_id})`), 2), link: '/lab/with-issue' })
  for (const r of decided.filter(mine).slice(0, 10)) {
    const fd = r.fms_data || {}
    if (fd.labDecision === 'approved') out.push({ id: `lab-ok-${r.id}`, type: 'lab', urgent: false,
      title: `${r.id} approved${fd.approvedLabNumber ? ` (Lab No ${fd.approvedLabNumber})` : ''}`, body: [r.party, r.unit].filter(Boolean).join(' · '), link: '/lab/approval' })
    else if (fd.labDecision === 'rejected') out.push({ id: `lab-rej-${r.id}`, type: 'lab', urgent: false,
      title: `${r.id} rejected — ${fd.redevelopRequestId ? `recheck ${fd.redevelopRequestId} started` : 'cancelled'}`, body: [r.party, r.unit].filter(Boolean).join(' · '), link: '/lab/submitted' })
  }
  return out
}
