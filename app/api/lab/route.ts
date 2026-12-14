import { NextRequest, NextResponse, after } from 'next/server'
import { guard, hasPage } from '@/lib/access'
import { dbSelect, dbSelectAll, dbInsert, dbUpdate, dbDelete, sb, auditLog, currentUsername } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { labNoKey } from '@/lib/labNo'
import { loadHolidays, loadSundayOff } from '@/lib/holidays'
import { linkToken, currentToken, appUrl } from '@/lib/labLinks'
import { mailInFms, mailIssue, mailDispatch, mailDecision, peopleOfIndents } from '@/lib/labMail'
import { partyKey, cleanName, noLabMasterTable } from '@/lib/labMasters'
import { labVisible, scopeLabel, type DataScope } from '@/lib/scope'
import { userKind, addMessage, newToken, hashToken, issueContext, noIssueTable, REPLY_LINK_DAYS } from '@/lib/labIssues'

// Lab Indent: "Request Given By" must be a person from Branch & Unit Master —
// the branch comes from that person; a party typed differently from Customer
// Master ("shree balaji tex") is saved with the Master spelling.
async function indentPeopleAndParty(payload: any): Promise<{ error?: string; patch: Record<string, any> }> {
  const patch: Record<string, any> = {}
  if (payload.requestGivenById !== undefined) {
    const { data, error } = await dbSelect<any>('lab_branch_members',
      { id: `eq.${payload.requestGivenById}`, limit: '1' }, 'id,name,is_active,lab_branches(name)')
    if (error) return { error: noLabMasterTable(error), patch }
    const m = data?.[0]
    if (!m) return { error: 'Pick "Request Given By" from the list (Branch & Unit Master).', patch }
    patch.request_given_by_id = m.id
    patch.request_given_by = m.name
    patch.branch = m.lab_branches?.name || null
  }
  if (payload.partyName !== undefined) {
    const name = cleanName(payload.partyName)
    if (!name) return { error: 'Party Name is required.', patch }
    const { data: cust } = await dbSelectAll<any>('customers', { is_active: 'eq.true' }, 'name')
    const hit = (cust || []).find((c: any) => partyKey(c.name) === partyKey(name))
    patch.party_name = hit ? hit.name : name
  }
  return { patch }
}

// ── Data access (lib/scope.ts): a restricted login sees only the indents of
// its units / parties / branches, their requests and those requests' issues.
async function visibleLab(sc: DataScope | null): Promise<{ indents: Set<string>; reqOk: (r: any) => boolean } | null> {
  if (!sc) return null
  const { data } = await dbSelectAll<any>('lab_indents', {}, 'id,unit,party_name,branch')
  const indents = new Set<string>((data || []).filter((i: any) => labVisible(sc, { unit: i.unit, party: i.party_name, branch: i.branch })).map((i: any) => i.id))
  return { indents, reqOk: (r: any) => !!r && (r.indent_id ? indents.has(r.indent_id) : (!sc.branches.length && labVisible(sc, { unit: r.unit, party: r.party }))) }
}
async function requestVisible(sc: DataScope | null, requestId: string): Promise<boolean> {
  if (!sc) return true
  const v = await visibleLab(sc)
  const { data } = await dbSelect<any>('lab_requests', { id: `eq.${requestId}`, limit: '1' }, 'id,indent_id,unit,party')
  return !!v && v.reqOk(data?.[0])
}
// each request's parcel (lab_dispatches) → r._dispatch, for the planned dates
// (lib/labPlan.ts) and the Lab Submitted page. Quietly nothing before section 34.
async function withDispatch(rows: any[]): Promise<any[]> {
  const ids = [...new Set(rows.map(r => r.dispatch_id).filter(Boolean))] as string[]
  if (!ids.length) return rows
  const { data } = await dbSelect<any>('lab_dispatches', { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})` },
    'id,sent_at,mode,courier,docket_no,cards,sent_to_name,sent_to_email,sent_to_mobile,branch,remark,sent_by,received_at,received_by,received_via')
  const m = new Map((data || []).map((d: any) => [d.id, d]))
  return rows.map(r => r.dispatch_id ? { ...r, _dispatch: m.get(r.dispatch_id) || null } : r)
}
const DISPATCH_LINK_DAYS = 30
const noDispatchTable = (e: string) => /lab_dispatches|dispatch_id/i.test(e) && /(does not exist|not find|schema cache|column)/i.test(e)
  ? 'Lab dip dispatch is not set up yet — run dyeflow-section34-mail-and-lab-dispatch.sql in Supabase first.' : e

// working days for the planned dates (lib/labPlan.ts): factory holidays + "Sunday is a holiday"
async function workdays() {
  const [h, sundayOff] = await Promise.all([loadHolidays(null), loadSundayOff()])
  return { holidays: (h.rows || []).map((x: any) => String(x.holiday_date).slice(0, 10)), sundayOff }
}
// every Lab Number used on a request (1st Submission), for the duplicate check
// and the Order Sheet's "Lab not approved" tag. key = letters + digits only.
async function labNumberIndex() {
  const { data, error } = await dbSelectAll<any>('lab_requests', { 'fms_data->labNumbers': 'not.is.null' },
    'id,indent_id,unit,party,shade_pantone,cancelled,ln:fms_data->labNumbers,ap:fms_data->>approvedLabNumber,dec:fms_data->>labDecision,decAt:fms_data->>labDecisionAt')
  const rows: { key: string; no: string; id: string; indent_id: string | null; unit: string | null; party: string | null; shade: string | null; approved: boolean; approvedAt: string | null }[] = []
  for (const r of data || []) {
    if (r.cancelled || !Array.isArray(r.ln)) continue
    for (const no of r.ln) {
      const key = labNoKey(no)
      if (!key) continue
      rows.push({ key, no: String(no), id: r.id, indent_id: r.indent_id || null, unit: r.unit, party: r.party, shade: r.shade_pantone,
        approved: r.dec === 'approved' && labNoKey(r.ap) === key, approvedAt: r.dec === 'approved' ? (r.decAt || null) : null })
    }
  }
  return { rows, error }
}
const notYours = () => NextResponse.json({ ok: false, error: 'This is outside your data access (unit / party / branch).' }, { status: 403 })
// what a restricted (unit / party / branch) login may do in Lab; everything else is Lab's work
const UNIT_ACTIONS = ['create_indent', 'update_indent', 'create_request', 'create_requests', 'post_message', 'mark_received']

export async function GET(req: NextRequest) {
  const g = await guard(req, 'lab', 'GET'); if (g.deny) return g.deny
  const sc = g.user?.scope || null
  const vis = await visibleLab(sc)
  const { searchParams } = new URL(req.url)
  const type      = searchParams.get('type')      // indents | requests | issues
  const indentId  = searchParams.get('indent_id')
  const requestId = searchParams.get('request_id')
  const recheck   = searchParams.get('recheck')

  // PC page: everything open in Lab, for ALL units / parties (Data access is
  // ignored on purpose) — only for logins that were given the PC page.
  if (type === 'pc') {
    if (!g.user?.isAdmin && !hasPage({ ...g.user!, pages: g.user!.ownPages }, ['/lab/pc-lab'], 'view')) {
      return NextResponse.json({ ok: false, error: "You don't have the PC page." }, { status: 403 })
    }
    const [rq, ind, iss, st, wd] = await Promise.all([
      dbSelectAll<any>('lab_requests', { order: 'created_at.asc' }),
      dbSelectAll<any>('lab_indents', {}, 'id,request_given_by,branch,order_status'),
      dbSelectAll<any>('lab_issues', { solved: 'not.is.true' }, 'id,request_id,description,status,created_at,last_message_at,raised_by'),
      dbSelect<any>('lab_settings', {}),
      workdays(),
    ])
    const err = rq.error || ind.error || iss.error || st.error
    if (err) return NextResponse.json({ ok: false, error: err }, { status: 500 })
    const settings: Record<string, string> = {}
    for (const r of st.data || []) settings[r.key] = r.value
    // finished requests (approved / rejected) and cancelled ones are left out
    const open = await withDispatch((rq.data || []).filter((r: any) => !r.cancelled && !r.fms_data?.labDecision))
    return NextResponse.json({ ok: true, requests: open, indents: ind.data, issues: iss.data, settings, workdays: wd })
  }

  if (type === 'indents') {
    const { data, error } = await dbSelect('lab_indents', { order: 'created_at.desc' })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, data: vis ? (data || []).filter((i: any) => vis.indents.has(i.id)) : data })
  }

  if (type === 'requests') {
    const query: Record<string, string> = { order: 'created_at.desc' }
    if (indentId)         query['indent_id']   = `eq.${indentId}`
    if (recheck === '1')  query['is_recheck']  = 'eq.true'
    if (recheck === '0')  query['is_recheck']  = 'eq.false'
    // ?view=… → only the rows that page works on (the open ones), so the
    // pages stay quick however many finished requests pile up.
    //   requested  not yet in Lab FMS
    //   fms        in Lab FMS, no Approve / Reject yet
    //   submitted  1st Submission done: waiting for a decision + decided in the last 7 days
    //   approved   approved ones (Approved Lab / Recipe pages)
    //   issues     requests with an open issue
    // &done=1&from=YYYY-MM-DD&to=YYYY-MM-DD (fms / submitted): also the finished
    // ones whose request date is in that range (last 30 days when not given).
    const view = searchParams.get('view')
    const J = (k: string) => `fms_data->>${k}`
    const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z'
    let doneQuery: Record<string, string> | null = null
    if (view === 'requested') query.confirmed = 'not.is.true'
    else if (view === 'fms') {
      query.confirmed = 'is.true'; query[J('labDecision')] = 'is.null'
      doneQuery = { confirmed: 'is.true', [J('labDecision')]: 'not.is.null' }
    } else if (view === 'submitted') {
      query.confirmed = 'is.true'; query[J('firstSubmissionAt')] = 'not.is.null'
      query.or = `(${J('labDecision')}.is.null,${J('labDecisionAt')}.gte.${utc(Date.now() - 7 * 86400000)})`
      doneQuery = { confirmed: 'is.true', [J('firstSubmissionAt')]: 'not.is.null', [J('labDecision')]: 'not.is.null' }
    } else if (view === 'approved') query[J('labDecision')] = 'eq.approved'
    else if (view === 'issues') {
      const { data: open, error: e1 } = await dbSelectAll<any>('lab_issues', { solved: 'not.is.true' }, 'request_id')
      if (e1) return NextResponse.json({ ok: false, error: e1 }, { status: 500 })
      const ids = [...new Set((open || []).map((i: any) => String(i.request_id)).filter(Boolean))]
      if (!ids.length) return NextResponse.json({ ok: true, data: [] })
      query.id = `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`
    }
    const { data, error } = await dbSelect('lab_requests', query)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    let rows: any[] = data || []
    if (doneQuery && searchParams.get('done') === '1') {
      const day = (v: string | null) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v! : ''
      const IST = 5.5 * 3600000
      const from = day(searchParams.get('from')), to = day(searchParams.get('to'))
      const fromMs = from ? Date.parse(from + 'T00:00:00Z') - IST : Date.now() - 30 * 86400000
      const parts = [`created_at.gte.${utc(fromMs)}`]
      if (to) parts.push(`created_at.lt.${utc(Date.parse(to + 'T00:00:00Z') - IST + 86400000)}`)
      const r2 = await dbSelect('lab_requests', { ...doneQuery, and: `(${parts.join(',')})`, order: 'created_at.desc' })
      if (r2.error) return NextResponse.json({ ok: false, error: r2.error }, { status: 500 })
      const have = new Set(rows.map(r => r.id))
      rows = [...rows, ...(r2.data || []).filter((r: any) => !have.has(r.id))]
        .sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')))
    }
    if (view === 'fms' || view === 'submitted') rows = await withDispatch(rows)
    return NextResponse.json({ ok: true, data: vis ? rows.filter(vis.reqOk) : rows })
  }

  // Manual recipes by Lab No. (Lab → Receipe page "Add Recipe"); ?lab_no=… → that one
  if (type === 'recipes') {
    const { data, error } = await dbSelectAll<any>('lab_recipes', { order: 'updated_at.desc' })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    // ?lab_no=L1850 also finds "L-1850" (only letters and digits count — lib/labNo.ts)
    const want = labNoKey(searchParams.get('lab_no'))
    return NextResponse.json({ ok: true, data: want ? (data || []).filter((r: any) => labNoKey(r.lab_no) === want) : data })
  }

  // one request's issues with their threads (the Issues popup)
  if (type === 'issue_thread') {
    if (!requestId) return NextResponse.json({ ok: false, error: 'request_id required' }, { status: 400 })
    if (!(await requestVisible(sc, requestId))) return notYours()
    const { data: iss, error } = await dbSelect<any>('lab_issues', { request_id: `eq.${requestId}`, order: 'created_at.asc' })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const ids = (iss || []).map((i: any) => i.id)
    let msgs: any[] = []
    if (ids.length) {
      const r = await dbSelect<any>('lab_issue_messages', { issue_id: `in.(${ids.map((x: string) => `"${x}"`).join(',')})`, order: 'created_at.asc' })
      if (r.error) return NextResponse.json({ ok: false, error: noIssueTable(r.error) }, { status: 500 })
      msgs = r.data || []
    }
    const ctx = iss?.[0] ? await issueContext(iss[0]) : { request: null, person: null }
    return NextResponse.json({ ok: true,
      issues: (iss || []).map((i: any) => ({ ...i, reply_token_hash: undefined, has_link: !!i.reply_token_hash, messages: msgs.filter(m => m.issue_id === i.id) })),
      person: ctx.person })
  }

  if (type === 'issues') {
    const query: Record<string, string> = { order: 'created_at.desc' }
    if (requestId) query['request_id'] = `eq.${requestId}`
    const { data, error } = await dbSelect('lab_issues', query)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    if (vis) {
      const { data: rq } = await dbSelectAll<any>('lab_requests', {}, 'id,indent_id,unit,party')
      const okReq = new Set((rq || []).filter(vis.reqOk).map((r: any) => r.id))
      return NextResponse.json({ ok: true, data: (data || []).filter((i: any) => okReq.has(i.request_id)) })
    }
    return NextResponse.json({ ok: true, data })
  }

  // Global day-offset settings for FMS planned-date calculations
  // (delivery_date_days, fabric_received_days) — returned as a flat
  // { key: value } map for easy use on the client.
  // ?type=report&from=YYYY-MM-DD&to=…&unit&branch&party → the Lab Report (lib/labReport.ts)
  if (type === 'report') {
    if (!g.user?.isAdmin && !hasPage(g.user!, ['/lab/report'], 'view')) return NextResponse.json({ ok: false, error: "You don't have the Lab Report page." }, { status: 403 })
    const ymd = (v: string | null) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v! : ''
    const from = ymd(searchParams.get('from')), to = ymd(searchParams.get('to'))
    if (!from || !to || from > to) return NextResponse.json({ ok: false, error: 'Pick a From and a To date.' }, { status: 400 })
    if (Date.parse(to) - Date.parse(from) > 400 * 86400000) return NextResponse.json({ ok: false, error: 'At most about one year at a time.' }, { status: 400 })
    try {
      const { buildReport } = await import('@/lib/labReport')
      const data = await buildReport({ from, to, unit: searchParams.get('unit') || '', branch: searchParams.get('branch') || '', party: searchParams.get('party') || '' }, vis ? vis.reqOk : undefined)
      return NextResponse.json({ ok: true, data })
    } catch (e: any) { return NextResponse.json({ ok: false, error: e?.message || String(e) }, { status: 500 }) }
  }

  // ?type=lab_numbers → every Lab Number with its request (duplicate check, Order Sheet tag)
  if (type === 'lab_numbers') {
    const { rows, error } = await labNumberIndex()
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, data: vis ? rows.filter(x => vis.reqOk({ id: x.id, indent_id: x.indent_id, unit: x.unit, party: x.party })) : rows })
  }

  if (type === 'settings') {
    const [{ data, error }, wd] = await Promise.all([dbSelect('lab_settings', {}), workdays()])
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const map: Record<string, string> = {}
    for (const row of (data || []) as any[]) map[row.key] = row.value
    return NextResponse.json({ ok: true, data: map, workdays: wd })
  }

  // Request panel (click a request no on any Lab page): the request, its indent,
  // every issue with its messages, the recheck chain, settings + working days.
  // ?type=indent_detail&id= → the indent with all its requests.
  if (type === 'request_detail' || type === 'indent_detail') {
    const id = String(searchParams.get('id') || '')
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const pc = !!g.user?.isAdmin || hasPage({ ...g.user!, pages: g.user!.ownPages }, ['/lab/pc-lab'], 'view')
    if (type === 'indent_detail') {
      const [{ data: ind, error }, { data: rq }] = await Promise.all([
        dbSelect<any>('lab_indents', { id: `eq.${id}`, limit: '1' }),
        dbSelectAll<any>('lab_requests', { indent_id: `eq.${id}`, order: 'created_at.asc' }),
      ])
      if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
      if (!ind?.[0]) return NextResponse.json({ ok: false, error: `${id} not found` }, { status: 404 })
      if (!pc && vis && !vis.indents.has(id)) return notYours()
      return NextResponse.json({ ok: true, indent: ind[0], requests: rq || [] })
    }
    const { data: rq, error } = await dbSelect<any>('lab_requests', { id: `eq.${id}`, limit: '1' })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const r = rq?.[0]
    if (!r) return NextResponse.json({ ok: false, error: `${id} not found` }, { status: 404 })
    if (!pc && vis && !vis.reqOk(r)) return notYours()
    const [ind, iss, kids, from, st, wd] = await Promise.all([
      r.indent_id ? dbSelect<any>('lab_indents', { id: `eq.${r.indent_id}`, limit: '1' }) : Promise.resolve({ data: [] as any[], error: null }),
      dbSelect<any>('lab_issues', { request_id: `eq.${id}`, order: 'created_at.asc' }),
      dbSelect<any>('lab_requests', { recheck_from_request_id: `eq.${id}`, order: 'created_at.asc' }, 'id,created_at,confirmed,fms_data,recheck_remark'),
      r.recheck_from_request_id ? dbSelect<any>('lab_requests', { id: `eq.${r.recheck_from_request_id}`, limit: '1' }, 'id,created_at,fms_data') : Promise.resolve({ data: [] as any[], error: null }),
      dbSelect<any>('lab_settings', {}),
      workdays(),
    ])
    const issues = iss.data || []
    let msgs: any[] = []
    if (issues.length) {
      const m = await dbSelect<any>('lab_issue_messages', { issue_id: `in.(${issues.map((i: any) => `"${i.id}"`).join(',')})`, order: 'created_at.asc' })
      msgs = m.data || []
    }
    const settings: Record<string, string> = {}
    for (const row of st.data || []) settings[row.key] = row.value
    const [rd] = await withDispatch([r])
    return NextResponse.json({ ok: true, request: rd, indent: ind.data?.[0] || null,
      issues: issues.map((i: any) => ({ ...i, reply_token_hash: undefined, messages: msgs.filter(m => m.issue_id === i.id) })),
      rechecks: kids.data || [], original: from.data?.[0] || null, settings, workdays: wd })
  }

  // Default: return all three
  const [indentsRes, requestsRes] = await Promise.all([
    dbSelect('lab_indents', { order: 'created_at.desc' }),
    dbSelect('lab_requests', { order: 'created_at.desc' }),
  ])
  return NextResponse.json({
    ok: true,
    indents:  vis ? (indentsRes.data || []).filter((i: any) => vis.indents.has(i.id)) : (indentsRes.data || []),
    requests: vis ? (requestsRes.data || []).filter(vis.reqOk) : (requestsRes.data || []),
  })
}

// A request with an OPEN issue never moves on to Lab FMS (it waits on the
// Requested page until every issue is solved).
async function withOpenIssues(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const { data } = await dbSelectAll<any>('lab_issues',
    { request_id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`, solved: 'not.is.true' }, 'request_id')
  return new Set((data || []).map((x: any) => x.request_id))
}

// Confirm (move to Lab FMS) the rows that have both ticks and no open issue.
async function confirmReady(ids: string[], now: string, who: string | null = null): Promise<{ moved: string[]; blocked: string[] }> {
  const blockedSet = await withOpenIssues(ids)
  const ok = ids.filter(x => !blockedSet.has(x))
  let moved: string[] = []
  if (ok.length) {
    const { data } = await sb<any[]>('/lab_requests', {
      method: 'PATCH',
      params: { id: `in.(${ok.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`, sample_received: 'is.true', parameters_ok: 'is.true', confirmed: 'not.is.true', select: 'id' },
      body: JSON.stringify({ confirmed: true, confirmed_at: now, confirmed_by: who }),
    })
    moved = Array.isArray(data) ? data.map((m: any) => m.id) : []
  }
  // "blocked" = both ticks done but held back by an open issue
  let blocked: string[] = []
  if (blockedSet.size) {
    const { data } = await dbSelect<any>('lab_requests', { id: `in.(${[...blockedSet].map(x => `"${x}"`).join(',')})`, sample_received: 'is.true', parameters_ok: 'is.true' }, 'id')
    blocked = (data || []).map((x: any) => x.id)
  }
  return { moved, blocked }
}

// Lab ids (LAB-IND-001, LR-0001, ISSUE-0001) are handed out HERE: the next
// number after the highest one in the table, and if two saves pick the same
// number at once the second simply takes the next one (it used to be worked
// out in the browser — a clash failed with "duplicate" or lost the issue).
async function insertWithNextId(table: string, prefix: string, width: number, row: Record<string, any>) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: ids, error: e1 } = await dbSelectAll<any>(table, { id: `like.${prefix}*` }, 'id')
    if (e1) return { data: null, error: e1, id: '' }
    const max = Math.max(0, ...(ids || []).map((x: any) => parseInt(String(x.id).slice(prefix.length).replace(/\D/g, ''), 10) || 0))
    const id = prefix + String(max + 1).padStart(width, '0')
    const { data, error } = await dbInsert(table, { ...row, id })
    if (!error) return { data, error: null, id }
    if (!/duplicate|already exists/i.test(error)) return { data: null, error, id: '' }
    await new Promise(r => setTimeout(r, 20 + Math.random() * 80))   // someone took it — read again
  }
  return { data: null, error: 'Could not get a free number — please try again.', id: '' }
}

export async function POST(req: NextRequest) {
  const body = await req.json()
  const g0 = await guard(req, 'lab', (body as any)?.action); if (g0.deny) return g0.deny
  const { action, id, ...payload } = body

  // Data access: a restricted login works only on its own unit / party / branch,
  // and only on the unit-side actions
  const me = g0.user?.username || null
  const sc = g0.user?.scope || null
  if (sc) {
    if (!UNIT_ACTIONS.includes(action)) return NextResponse.json({ ok: false, error: 'Only Lab can do this.' }, { status: 403 })
    const vis = await visibleLab(sc)
    if (action === 'update_indent' && !vis!.indents.has(String(id))) return notYours()
    if (action === 'create_requests' && !vis!.indents.has(String(payload.indentId))) return notYours()
    if (action === 'mark_received') {
      const { data: rs } = await dbSelect<any>('lab_requests', { dispatch_id: `eq.${String(payload.dispatchId || '')}` }, 'id,indent_id,unit,party')
      if (!rs?.length || !rs.every((r: any) => vis!.reqOk(r))) return notYours()
    }
    if (action === 'create_request') {
      if (payload.isRecheck) return NextResponse.json({ ok: false, error: 'Only Lab can do this.' }, { status: 403 })
      if (!vis!.indents.has(String(payload.indentId))) return notYours()
    }
    if (action === 'post_message') {
      const { data: iss } = await dbSelect<any>('lab_issues', { id: `eq.${payload.issueId}`, limit: '1' }, 'request_id')
      if (!iss?.[0] || !(await requestVisible(sc, iss[0].request_id))) return notYours()
    }
  }

  // ── Indents ──────────────────────────────────────────────────────────────

  if (action === 'create_indent') {
    if (!payload.requestGivenById) return NextResponse.json({ ok: false, error: 'Pick "Request Given By" from the list.' }, { status: 400 })
    const pp = await indentPeopleAndParty(payload)
    if (pp.error) return NextResponse.json({ ok: false, error: pp.error }, { status: 400 })
    if (!labVisible(sc, { unit: payload.unit, party: pp.patch.party_name, branch: pp.patch.branch })) {
      return NextResponse.json({ ok: false, error: `You can only make indents for your own data access (${scopeLabel(sc)}).` }, { status: 403 })
    }
    const { data, error, id: newId } = await insertWithNextId('lab_indents', 'LAB-IND-', 3, {
      unit:              payload.unit,
      quality:           payload.quality,
      num_lab_dip:       parseInt(payload.numberOfLabDip) || 1,
      order_status:      payload.orderStatus,
      remarks:           payload.remarks || null,
      request_image:     payload.requestImage || null,
      closed:            false,
      created_by:        me,
      ...pp.patch,      // party_name, request_given_by(_id), branch
    })
    if (!error) await auditLog({ action: 'create', entity_type: 'lab_indent', entity_id: newId, new_value: `${pp.patch.party_name || ''} · ${payload.quality || ''} · ${payload.numberOfLabDip || 1} dips`.slice(0, 200) })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, data, id: newId })
  }

  if (action === 'update_indent') {
    const patch: Record<string, any> = {}
    const pp = await indentPeopleAndParty(payload)
    if (pp.error) return NextResponse.json({ ok: false, error: pp.error }, { status: 400 })
    Object.assign(patch, pp.patch)
    if (sc) {
      const { data: cur } = await dbSelect<any>('lab_indents', { id: `eq.${id}`, limit: '1' }, 'unit,party_name,branch')
      const after = { unit: payload.unit ?? cur?.[0]?.unit, party: patch.party_name ?? cur?.[0]?.party_name, branch: patch.branch ?? cur?.[0]?.branch }
      if (!labVisible(sc, after)) return NextResponse.json({ ok: false, error: `Unit / party / person must stay inside your data access (${scopeLabel(sc)}).` }, { status: 403 })
    }
    if (payload.unit              !== undefined) patch.unit               = payload.unit
    if (payload.quality           !== undefined) patch.quality            = payload.quality
    if (payload.numberOfLabDip    !== undefined) patch.num_lab_dip        = parseInt(payload.numberOfLabDip) || 1
    if (payload.orderStatus       !== undefined) patch.order_status       = payload.orderStatus
    if (payload.remarks           !== undefined) patch.remarks            = payload.remarks
    if (payload.requestImage      !== undefined) patch.request_image      = payload.requestImage
    if (payload.closed            !== undefined) patch.closed             = payload.closed
    const { error } = await dbUpdate('lab_indents', { id }, patch)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // ── Requests ──────────────────────────────────────────────────────────────

  if (action === 'create_request') {
    const row = {
      indent_id:                payload.indentId || null,
      unit:                     payload.unit || null,
      party:                    payload.party || null,
      quality:                  payload.quality || null,
      light_source:             payload.lightSource || null,
      light_source_other:       payload.lightSourceOther || null,
      yarn_design:              payload.yarnDesign,
      shade_pantone:            payload.shadePantone,
      fastness_type:            payload.fastnessType,
      fastness_remark:          payload.fastnessRemark || null,
      other_remark:             payload.otherRemark || null,
      is_recheck:               payload.isRecheck || false,
      recheck_from_request_id:  payload.recheckFromRequestId || null,
      recheck_remark:           payload.recheckRemark || null,
      created_by:               me,
    } as Record<string, any>
    // A recheck keeps the old number: LR-0026 → LR-0026-R → LR-0026-RR …
    // (if that number is somehow taken, one more R is added)
    if (payload.isRecheck && payload.recheckFromRequestId) {
      // a recheck needs no Sample Received / Parameters OK — it goes straight to Lab FMS
      const nowR = new Date().toISOString()
      Object.assign(row, { confirmed: true, confirmed_at: nowR, confirmed_by: me })
      const from = String(payload.recheckFromRequestId)
      let rid = /-R+$/.test(from) ? from + 'R' : from + '-R'
      for (let i = 0; i < 10; i++) {
        const { data, error } = await dbInsert('lab_requests', { ...row, id: rid })
        if (!error) {
          await auditLog({ action: 'create_recheck', entity_type: 'lab_request', entity_id: rid, old_value: from, new_value: 'straight to Lab FMS', note: payload.recheckRemark || undefined })
          return NextResponse.json({ ok: true, data, id: rid })
        }
        if (!/duplicate|already exists/i.test(error)) return NextResponse.json({ ok: false, error }, { status: 500 })
        rid += 'R'
      }
      return NextResponse.json({ ok: false, error: 'Could not get a free recheck number.' }, { status: 500 })
    }
    const { data, error, id: newId } = await insertWithNextId('lab_requests', 'LR-', 4, row)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'create', entity_type: 'lab_request', entity_id: newId, new_value: `${row.party || ''} · ${row.shade_pantone || ''}`.slice(0, 200), note: row.indent_id || undefined })
    return NextResponse.json({ ok: true, data, id: newId })
  }

  // Many requests of one indent in one go (New Request grid on Lab Indent).
  // Unit / party / quality come from the indent itself. Not more lines than
  // the indent has LabDIP left; numbers are given in line order (LR-0276,
  // LR-0277 …) and all lines are saved together — or none.
  if (action === 'create_requests') {
    const lines: any[] = Array.isArray(payload.rows) ? payload.rows : []
    if (!lines.length) return NextResponse.json({ ok: false, error: 'No lines to save.' }, { status: 400 })
    if (lines.length > 200) return NextResponse.json({ ok: false, error: 'Too many lines at once (max 200).' }, { status: 400 })
    const { data: ind, error: e0 } = await dbSelect<any>('lab_indents', { id: `eq.${payload.indentId}`, limit: '1' })
    if (e0) return NextResponse.json({ ok: false, error: e0 }, { status: 500 })
    const indent = ind?.[0]
    if (!indent) return NextResponse.json({ ok: false, error: 'Indent not found.' }, { status: 404 })
    if (indent.closed) return NextResponse.json({ ok: false, error: `${indent.id} is closed.` }, { status: 400 })
    const txt = (v: any) => String(v ?? '').trim()
    const bad = lines.findIndex(l => !txt(l.shadePantone) || !txt(l.yarnDesign) || !txt(l.fastnessType) || !txt(l.lightSource) || (l.lightSource === 'Other' && !txt(l.lightSourceOther)))
    if (bad >= 0) return NextResponse.json({ ok: false, error: `Line ${bad + 1}: Shade, Yarn Design, Fastness and Light Source are required.` }, { status: 400 })
    const built = lines.map(l => ({
      indent_id: indent.id, unit: indent.unit || null, party: indent.party_name || null, quality: indent.quality || null,
      light_source: txt(l.lightSource), light_source_other: l.lightSource === 'Other' ? txt(l.lightSourceOther) : null,
      yarn_design: txt(l.yarnDesign), shade_pantone: txt(l.shadePantone), fastness_type: txt(l.fastnessType),
      fastness_remark: txt(l.fastnessRemark) || null, other_remark: txt(l.otherRemark) || null,
      is_recheck: false, created_by: me,
    }))
    for (let attempt = 0; attempt < 6; attempt++) {
      // same count as the Lab Indent page: every request made on this indent
      const [{ data: mine, error: e1 }, { data: all, error: e2 }] = await Promise.all([
        dbSelectAll<any>('lab_requests', { indent_id: `eq.${indent.id}` }, 'id'),
        dbSelectAll<any>('lab_requests', { id: 'like.LR-*' }, 'id'),
      ])
      if (e1 || e2) return NextResponse.json({ ok: false, error: e1 || e2 }, { status: 500 })
      const left = Math.max(0, (parseInt(indent.num_lab_dip) || 0) - (mine || []).length)
      if (built.length > left) return NextResponse.json({ ok: false, error: `${indent.id} has only ${left} LabDIP left — you sent ${built.length} lines.`, left }, { status: 400 })
      const max = Math.max(0, ...(all || []).map((x: any) => parseInt(String(x.id).slice(3).replace(/\D/g, ''), 10) || 0))
      const ids = built.map((_, i) => 'LR-' + String(max + 1 + i).padStart(4, '0'))
      const { error } = await sb<any[]>('/lab_requests', { method: 'POST', body: JSON.stringify(built.map((b, i) => ({ ...b, id: ids[i] }))), headers: { 'Prefer': 'return=minimal' } })
      if (!error) {
        await auditLog({ action: 'create', entity_type: 'lab_request', entity_id: ids.length === 1 ? ids[0] : `${ids[0]} – ${ids[ids.length - 1]}`,
          new_value: `${indent.party_name || ''} · ${built.map(b => b.shade_pantone).join(', ')}`.slice(0, 200), note: `${indent.id} · ${ids.length} request(s)` })
        return NextResponse.json({ ok: true, ids })
      }
      if (!/duplicate|already exists/i.test(error)) return NextResponse.json({ ok: false, error }, { status: 500 })
      await new Promise(r => setTimeout(r, 30 + Math.random() * 120))   // someone took a number — read again
    }
    return NextResponse.json({ ok: false, error: 'Could not get free numbers — please try again.' }, { status: 500 })
  }

  // Two independent confirmations — request only moves to FMS (confirmed=true)
  // once BOTH sample_received and parameters_ok are true.
  // One click or many (ids[]): one update for all rows, then one more that
  // confirms (moves to FMS) the rows that now have BOTH ticks.
  if (action === 'mark_sample_received' || action === 'mark_parameters_ok') {
    const ids: string[] = (Array.isArray(payload.ids) ? payload.ids : [id]).map(String).filter(Boolean)
    if (!ids.length) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    if (ids.length > 500) return NextResponse.json({ ok: false, error: 'Too many at once (max 500)' }, { status: 400 })
    const field = action === 'mark_sample_received' ? 'sample_received' : 'parameters_ok'
    const now = new Date().toISOString()
    const inList = `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`
    // only rows not ticked yet get the time (a second click keeps the first time)
    const { data: upd, error } = await sb<any[]>('/lab_requests', {
      method: 'PATCH', params: { id: inList, [field]: 'not.is.true', select: 'id' },
      body: JSON.stringify({ [field]: true, [`${field}_at`]: now, [`${field}_by`]: me }),
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    // Then confirm (move to FMS) only where BOTH are ticked by now and no issue
    // is open — whichever of two clicks at the same moment lands last does it.
    const { moved, blocked } = await confirmReady(ids, now, me)
    if (moved.length) after(() => mailInFms(moved, me))
    const done = Array.isArray(upd) ? upd.map((u: any) => u.id) : []
    if (done.length) await auditLog({ action, entity_type: 'lab_request', entity_id: done.length === 1 ? done[0] : `${done.length} requests`,
      new_value: done.slice(0, 30).join(', '), note: moved.length ? `moved to Lab FMS: ${moved.join(', ')}` : undefined })
    return NextResponse.json({ ok: true, at: now, by: me, updated: Array.isArray(upd) ? upd.map((u: any) => u.id) : [],
      movedIds: moved, blockedIds: blocked, movedToFms: moved.length > 0 })
  }

  // (The old one-click "Confirm" of the Rechecked / PC Lab pages is gone: a
  // request reaches Lab FMS only through both ticks; a recheck goes there by itself.)
  if (action === 'confirm_request') {
    return NextResponse.json({ ok: false, error: 'Confirm is no longer used — tick Sample Received and Parameters OK on Lab Requested.' }, { status: 400 })
  }

  // PC page: a follow-up remark on an overdue request
  if (action === 'pc_remark') {
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const remark = String(payload.remark || '').trim().slice(0, 500)
    const { error } = await dbUpdate('lab_requests', { id }, { pc_remark: remark || null, pc_remark_by: remark ? me : null, pc_remark_at: remark ? new Date().toISOString() : null })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true, by: me })
  }

  // Lab FMS "Delete": the request goes back to the Requested page — both
  // ticks are cleared (they are done again there) and its FMS progress is wiped.
  if (action === 'return_to_requested') {
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { data: rows } = await sb<any[]>('/lab_requests', {
      method: 'PATCH', params: { id: `eq.${id}`, confirmed: 'is.true', select: 'id,fms_data' },
      body: JSON.stringify({ confirmed: false, confirmed_at: null, sample_received: false, sample_received_at: null,
        parameters_ok: false, parameters_ok_at: null, fms_data: {} }),
    })
    if (!Array.isArray(rows) || !rows.length) return NextResponse.json({ ok: false, stale: true, error: 'This request is not in Lab FMS any more. Refresh the page.' }, { status: 409 })
    await auditLog({ action: 'return_to_requested', entity_type: 'lab_request', entity_id: id, note: 'removed from Lab FMS — back on Lab Requested' })
    return NextResponse.json({ ok: true })
  }

  // Set a few FMS fields of one request without touching the others (two
  // cells of the same row saved one after the other can't wipe each other).
  if (action === 'merge_fms') {
    if (!id || !payload.fmsPatch || typeof payload.fmsPatch !== 'object') return NextResponse.json({ ok: false, error: 'id and fmsPatch required' }, { status: 400 })
    const { data: rows, error: e1 } = await dbSelect<any>('lab_requests', { id: `eq.${id}`, limit: '1' }, 'id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: e1 }, { status: 500 })
    if (!rows?.[0]) return NextResponse.json({ ok: false, error: 'Request not found' }, { status: 404 })
    // who did it: <step>By next to each step that was set (cleared with the step)
    const STAMP: Record<string, string> = { chartNumber: 'chartNumberBy', deliveryDate: 'deliveryDateBy', fabricRequired: 'fabricRequiredBy',
      fabricReceivedAt: 'fabricReceivedBy', firstSubmissionAt: 'firstSubmissionBy', labApprovalAt: 'labApprovalBy', labDecision: 'labDecisionBy', recipe: 'recipeBy' }
    const patch: Record<string, any> = { ...payload.fmsPatch }
    // one Lab Number = one lab dip: not twice in this list, not on another request
    if (Array.isArray(patch.labNumbers)) {
      patch.labNumbers = patch.labNumbers.map((v: any) => String(v ?? '').trim()).filter(Boolean)
      const seen = new Map<string, string>()
      for (const no of patch.labNumbers) {
        const k = labNoKey(no)
        if (!k) return NextResponse.json({ ok: false, error: `"${no}" is not a Lab Number (it needs letters or digits).` }, { status: 400 })
        if (seen.has(k)) return NextResponse.json({ ok: false, error: `${no} is typed twice (same as ${seen.get(k)}).` }, { status: 400 })
        seen.set(k, no)
      }
      const { rows: used, error: eL } = await labNumberIndex()
      if (eL) return NextResponse.json({ ok: false, error: eL }, { status: 500 })
      const clash = used.find(u => u.id !== id && seen.has(u.key))
      if (clash) return NextResponse.json({ ok: false, duplicate: clash,
        error: `${seen.get(clash.key)} is already used on ${clash.id} (${[clash.unit, clash.party, clash.shade].filter(Boolean).join(' · ')}). One Lab Number can belong to only one request.` }, { status: 409 })
    }
    for (const [k, byKey] of Object.entries(STAMP)) if (k in patch) patch[byKey] = patch[k] ? me : null
    if ('labDecision' in patch) patch.labDecisionAt = patch.labDecision ? new Date().toISOString() : null
    if ('recipe' in patch) patch.recipeAt = new Date().toISOString()
    const merged = { ...(rows[0].fms_data || {}), ...patch }
    const { error } = await dbUpdate('lab_requests', { id }, { fms_data: merged })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const brief = Object.entries(payload.fmsPatch).map(([k, v]) => `${k}: ${v === null || v === '' ? '(cleared)' : typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v).slice(0, 60)}`).join(' · ')
    await auditLog({ action: 'lab_fms', entity_type: 'lab_request', entity_id: id, new_value: brief.slice(0, 300) })
    if (patch.labDecision && patch.labDecision !== rows[0].fms_data?.labDecision) after(() => mailDecision(String(id), me))
    return NextResponse.json({ ok: true, fms_data: merged })
  }

  // ── Lab dip dispatch (C1) ───────────────────────────────────────────────
  // send_dispatch { ids[], mode, courier, docketNo, cards, remark }: one parcel
  // for requests of ONE person (Request Given By), 1st Submission done, no
  // decision yet, not in a parcel already. The person gets a mail with a
  // "received" link (when the Lab dip sent mail is ON); Lab can share it on WhatsApp.
  if (action === 'send_dispatch') {
    const ids: string[] = (Array.isArray(payload.ids) ? payload.ids : []).map(String).filter(Boolean)
    const mode = String(payload.mode || '').trim()
    if (!ids.length) return NextResponse.json({ ok: false, error: 'Tick the requests to send.' }, { status: 400 })
    if (!['Hand', 'Courier', 'Transport', 'Own staff'].includes(mode)) return NextResponse.json({ ok: false, error: 'Choose how they are sent.' }, { status: 400 })
    if (mode === 'Courier' && !String(payload.courier || '').trim()) return NextResponse.json({ ok: false, error: 'Type the courier name.' }, { status: 400 })
    const { data: rs, error: e1 } = await dbSelect<any>('lab_requests', { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})` }, 'id,indent_id,unit,party,cancelled,dispatch_id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: noDispatchTable(e1) }, { status: 500 })
    const found = rs || []
    const bad = ids.find(x => !found.some((r: any) => r.id === x))
    if (bad) return NextResponse.json({ ok: false, error: `${bad} not found.` }, { status: 404 })
    for (const r of found) {
      if (r.cancelled) return NextResponse.json({ ok: false, error: `${r.id} is cancelled.` }, { status: 400 })
      if (!r.fms_data?.firstSubmissionAt) return NextResponse.json({ ok: false, error: `${r.id}: 1st Submission is not done yet.` }, { status: 400 })
      if (r.fms_data?.labDecision) return NextResponse.json({ ok: false, error: `${r.id} is already ${r.fms_data.labDecision}.` }, { status: 400 })
      if (r.dispatch_id) return NextResponse.json({ ok: false, error: `${r.id} was already sent (${r.dispatch_id}).` }, { status: 409 })
    }
    const people = await peopleOfIndents(found.map((r: any) => r.indent_id))
    const keyOf = (r: any) => { const p = people.get(r.indent_id); return p?.memberId || `${(p?.name || '').toLowerCase()}|${(p?.branch || '').toLowerCase()}` }
    if (new Set(found.map(keyOf)).size > 1) return NextResponse.json({ ok: false, error: 'One parcel goes to one person — tick requests of the same "Request Given By" only.' }, { status: 400 })
    const p = people.get(found[0].indent_id)
    const units = [...new Set(found.map((r: any) => r.unit).filter(Boolean))]
    const now = new Date().toISOString()
    const expires = new Date(Date.now() + DISPATCH_LINK_DAYS * 86400_000).toISOString()
    const { error, id: did } = await insertWithNextId('lab_dispatches', 'LD-', 4, {
      sent_at: now, mode, courier: String(payload.courier || '').trim() || null, docket_no: String(payload.docketNo || '').trim() || null,
      cards: parseInt(payload.cards) > 0 ? parseInt(payload.cards) : null, remark: String(payload.remark || '').trim() || null,
      sent_to_name: p?.name || null, sent_to_member_id: p?.memberId || null, sent_to_email: p?.email || null, sent_to_mobile: p?.mobile || null,
      branch: p?.branch || null, unit: units.join(', ') || null, sent_by: me, token_expires_at: expires,
    })
    if (error) return NextResponse.json({ ok: false, error: noDispatchTable(error) }, { status: 500 })
    const token = linkToken('dispatch', did, expires)
    await dbUpdate('lab_dispatches', { id: did }, { token_hash: hashToken(token) })
    // only requests not in a parcel yet (two people sending at the same moment)
    const { data: upd, error: e2 } = await sb<any[]>('/lab_requests', { method: 'PATCH',
      params: { id: `in.(${ids.map(x => `"${x.replace(/"/g, '')}"`).join(',')})`, dispatch_id: 'is.null', select: 'id' }, body: JSON.stringify({ dispatch_id: did }) })
    if (e2) return NextResponse.json({ ok: false, error: noDispatchTable(e2) }, { status: 500 })
    const put = Array.isArray(upd) ? upd.map((u: any) => u.id) : []
    if (!put.length) { await dbDelete('lab_dispatches', { id: did }); return NextResponse.json({ ok: false, error: 'These requests were just sent by someone else — refresh the page.' }, { status: 409 }) }
    await auditLog({ action: 'lab_dispatch', entity_type: 'lab_dispatch', entity_id: did, new_value: `${put.join(', ')} → ${p?.name || '?'} · ${mode}${payload.docketNo ? ' ' + payload.docketNo : ''}`.slice(0, 300) })
    const link = `${appUrl(req)}/lab-receive/${token}`
    const { data: dd } = await dbSelect<any>('lab_dispatches', { id: `eq.${did}`, limit: '1' })
    if (dd?.[0]) after(() => mailDispatch(dd[0], link, me))
    return NextResponse.json({ ok: true, id: did, ids: put, link, person: p || null, at: now, by: me })
  }

  // mark_received { dispatchId }: Lab (e.g. told on the phone) or the unit's own login
  if (action === 'mark_received') {
    const did = String(payload.dispatchId || '')
    const { data: dd, error: e1 } = await dbSelect<any>('lab_dispatches', { id: `eq.${did}`, limit: '1' })
    if (e1) return NextResponse.json({ ok: false, error: noDispatchTable(e1) }, { status: 500 })
    const d = dd?.[0]
    if (!d) return NextResponse.json({ ok: false, error: 'Parcel not found.' }, { status: 404 })
    if (d.received_at) return NextResponse.json({ ok: true, already: true, at: d.received_at, by: d.received_by })
    const now = new Date().toISOString()
    const { error } = await dbUpdate('lab_dispatches', { id: did }, { received_at: now, received_by: me, received_via: 'erp' })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'lab_dispatch_received', entity_type: 'lab_dispatch', entity_id: did, new_value: `by ${me || '?'} (ERP)` })
    return NextResponse.json({ ok: true, at: now, by: me })
  }

  // cancel_dispatch { dispatchId }: a parcel entered by mistake — its requests
  // go back to "not sent". Not once any of them is approved / rejected.
  if (action === 'cancel_dispatch') {
    const did = String(payload.dispatchId || '')
    const { data: rs, error: e1 } = await dbSelect<any>('lab_requests', { dispatch_id: `eq.${did}` }, 'id,fms_data')
    if (e1) return NextResponse.json({ ok: false, error: noDispatchTable(e1) }, { status: 500 })
    const decided = (rs || []).find((r: any) => r.fms_data?.labDecision)
    if (decided) return NextResponse.json({ ok: false, error: `${decided.id} is already ${decided.fms_data.labDecision} — this parcel can't be undone.` }, { status: 409 })
    const { error } = await sb('/lab_requests', { method: 'PATCH', params: { dispatch_id: `eq.${did}` }, body: JSON.stringify({ dispatch_id: null }), headers: { Prefer: 'return=minimal' } })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await dbDelete('lab_dispatches', { id: did })
    await auditLog({ action: 'lab_dispatch_cancel', entity_type: 'lab_dispatch', entity_id: did, old_value: (rs || []).map((r: any) => r.id).join(', ') })
    return NextResponse.json({ ok: true })
  }

  // the "received" link again (to share on WhatsApp) — the same link as in the mail
  if (action === 'dispatch_link') {
    const did = String(payload.dispatchId || '')
    const { data: dd } = await dbSelect<any>('lab_dispatches', { id: `eq.${did}`, limit: '1' })
    const d = dd?.[0]
    if (!d) return NextResponse.json({ ok: false, error: 'Parcel not found.' }, { status: 404 })
    let token = currentToken('dispatch', d.id, d.token_expires_at, d.token_hash)
    if (!token) {
      const expires = new Date(Date.now() + DISPATCH_LINK_DAYS * 86400_000).toISOString()
      token = linkToken('dispatch', d.id, expires)
      await dbUpdate('lab_dispatches', { id: d.id }, { token_hash: hashToken(token), token_expires_at: expires })
    }
    return NextResponse.json({ ok: true, link: `${appUrl(req)}/lab-receive/${token}`, person: { name: d.sent_to_name, mobile: d.sent_to_mobile, email: d.sent_to_email } })
  }

  if (action === 'update_request') {
    const patch: Record<string, any> = {}
    // (fms data is changed only through merge_fms — one field at a time — so
    //  two users on the same request can't wipe each other's entries)
    if (payload.fmsData   !== undefined) return NextResponse.json({ ok: false, error: 'This page is out of date — refresh it (Ctrl+F5) and try again.' }, { status: 409 })
    if (payload.confirmed !== undefined) patch.confirmed   = payload.confirmed
    const { error } = await dbUpdate('lab_requests', { id }, patch)
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  // ── Issues ────────────────────────────────────────────────────────────────

  if (action === 'create_issue') {
    if (!payload.requestId || !String(payload.description || '').trim()) {
      return NextResponse.json({ ok: false, error: 'requestId and description required' }, { status: 400 })
    }
    const { data, error, id: newId } = await insertWithNextId('lab_issues', 'ISSUE-', 4, {
      request_id:  payload.requestId,
      description: payload.description,
      priority:    payload.priority || 'Medium',
      solved:      false,
      status:      'open',
      raised_by:   g0.user?.username || null,
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    // the private reply link is made now, so the mail (and a later WhatsApp share) carry the same one
    const expires = new Date(Date.now() + REPLY_LINK_DAYS * 86400_000).toISOString()
    const token = linkToken('issue', newId, expires)
    const ctx = await issueContext({ request_id: payload.requestId }).catch(() => ({ person: null as any }))
    const { error: eT } = await dbUpdate('lab_issues', { id: newId }, { reply_token_hash: hashToken(token), reply_expires_at: expires, reply_to_name: ctx.person?.name || null })
    if (!eT) {
      const link = `${appUrl(req)}/lab-reply/${token}`
      after(() => mailIssue({ id: newId, request_id: payload.requestId, description: payload.description }, link, me))
    }
    return NextResponse.json({ ok: true, data, id: newId })
  }

  if (action === 'toggle_issue') {
    const { data: existing } = await dbSelect('lab_issues', { id: `eq.${id}` })
    const issue = existing?.[0]
    if (!issue) return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 })
    // only Lab marks an issue solved (unit staff can only reply)
    const who = await userKind(g0.user!.id)
    if (who.kind !== 'lab') return NextResponse.json({ ok: false, error: 'Only Lab can mark an issue solved — reply in the thread instead.' }, { status: 403 })
    // the page sends the value it wants (a double click no longer flips it back)
    const solved = typeof payload.solved === 'boolean' ? payload.solved : !issue.solved
    if (solved === !!issue.solved) return NextResponse.json({ ok: true })
    const now = new Date().toISOString()
    const { error } = await dbUpdate('lab_issues', { id }, {
      solved,
      solved_at: solved ? now : null,
      status: solved ? 'solved' : 'open',
      solved_by: solved ? who.username : null,
      // (the reply link then only shows "already solved" — lib/labIssues issueByToken)
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    // last open issue solved and both ticks done → the request moves to FMS now
    const { moved } = solved && issue.request_id ? await confirmReady([issue.request_id], now, me) : { moved: [] as string[] }
    if (moved.length) after(() => mailInFms(moved, me))
    return NextResponse.json({ ok: true, movedToFms: moved.length > 0, movedIds: moved })
  }

  // a message in an issue thread (Lab or unit staff, from the ERP)
  if (action === 'post_message') {
    const { data: rows } = await dbSelect<any>('lab_issues', { id: `eq.${payload.issueId}`, limit: '1' })
    const issue = rows?.[0]
    if (!issue) return NextResponse.json({ ok: false, error: 'Issue not found' }, { status: 404 })
    const who = await userKind(g0.user!.id)
    const r = await addMessage(issue, { author: who.username, kind: who.kind, via: 'erp', body: payload.body, images: payload.images || [] })
    if (r.error) return NextResponse.json({ ok: false, error: r.error }, { status: 400 })
    return NextResponse.json({ ok: true, data: r.data })
  }

  // a private reply link for the branch person (sent on WhatsApp by Lab).
  // A new link replaces the old one.
  if (action === 'reply_link') {
    const { data: rows, error: e1 } = await dbSelect<any>('lab_issues', { id: `eq.${payload.issueId}`, limit: '1' })
    if (e1) return NextResponse.json({ ok: false, error: noIssueTable(e1) }, { status: 500 })
    const issue = rows?.[0]
    if (!issue) return NextResponse.json({ ok: false, error: 'Issue not found' }, { status: 404 })
    if (issue.solved) return NextResponse.json({ ok: false, error: 'This issue is already solved.' }, { status: 409 })
    const ctx = await issueContext(issue)
    // the link already sent (mail / an earlier share) stays valid: the same one is given again
    const same = currentToken('issue', issue.id, issue.reply_expires_at, issue.reply_token_hash)
    const expires = same ? new Date(issue.reply_expires_at).toISOString() : new Date(Date.now() + REPLY_LINK_DAYS * 86400_000).toISOString()
    const token = same || linkToken('issue', issue.id, expires)
    if (!same) {
      const { error } = await dbUpdate('lab_issues', { id: issue.id }, { reply_token_hash: hashToken(token), reply_expires_at: expires, reply_to_name: ctx.person?.name || null })
      if (error) return NextResponse.json({ ok: false, error: noIssueTable(error) }, { status: 500 })
    }
    await auditLog({ action: 'issue_reply_link', entity_type: 'lab_issue', entity_id: issue.id, new_value: ctx.person?.name || '' })
    return NextResponse.json({ ok: true, token, expires, person: ctx.person, request: ctx.request })
  }

  // ── Settings ─────────────────────────────────────────────────────

  // ── Manual recipes by Lab No. ────────────────────────────────────────────
  // save_recipe: new, or replace when the Lab No. already has one (the page
  // asks "replace it?" and sends replace: true). delete_recipe: admin only.
  if (action === 'save_recipe') {
    const labNo = String(payload.labNo ?? '').replace(/\s+/g, ' ').trim().toUpperCase()
    if (!labNo) return NextResponse.json({ ok: false, error: 'Lab No. is required.' }, { status: 400 })
    if (labNo.length > 40) return NextResponse.json({ ok: false, error: 'Lab No. can be at most 40 characters.' }, { status: 400 })
    const recipe = (Array.isArray(payload.recipe) ? payload.recipe : [])
      .map((r: any) => ({ name: String(r?.name ?? '').trim().slice(0, 120), qty: String(r?.qty ?? '').trim().slice(0, 40), ...(r?.unit === '%' || r?.unit === 'g/L' ? { unit: r.unit } : {}) }))
      .filter((r: any) => r.name)
    if (!recipe.length) return NextResponse.json({ ok: false, error: 'Add at least one colour / chemical.' }, { status: 400 })
    const text = (v: any, n = 120) => { const t = String(v ?? '').trim(); return t ? t.slice(0, n) : null }
    const who = await currentUsername()
    // the same number written differently ("L1850" vs "L-1850") counts as the same recipe
    const { data: allRec } = await dbSelectAll<any>('lab_recipes', {}, 'id,lab_no,recipe')
    const existing = (allRec || []).find((r: any) => labNoKey(r.lab_no) === labNoKey(labNo))
    if (existing && id && existing.id !== id) {
      return NextResponse.json({ ok: false, error: `${existing.lab_no} already has its own recipe — edit that one instead.` }, { status: 409 })
    }
    if (existing && !id && !payload.replace) {
      return NextResponse.json({ ok: false, exists: true, error: `${existing.lab_no} already has a recipe${existing.lab_no !== labNo ? ` (same number as ${labNo})` : ''}.` }, { status: 409 })
    }
    const row = { lab_no: labNo, party: text(payload.party), shade: text(payload.shade), article: text(payload.article),
      remarks: text(payload.remarks, 500), recipe, updated_by: who, updated_at: new Date().toISOString(),
      // own liquor ratio for costing (section 34) — only sent when set, so saving works before that update too
      ...(parseFloat(payload.liquorRatio) > 0 ? { liquor_ratio: parseFloat(payload.liquorRatio) } : {}) } as Record<string, any>
    const target = existing?.id || id
    if (target) {
      const { error } = await dbUpdate('lab_recipes', { id: target }, row)
      if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
      await auditLog({ action: 'recipe_update', entity_type: 'lab_recipe', entity_id: target,
        old_value: existing ? JSON.stringify(existing.recipe).slice(0, 400) : undefined,
        new_value: `${labNo}: ${recipe.map((r: any) => `${r.name} ${r.qty}`.trim()).join(', ')}`.slice(0, 400) })
      return NextResponse.json({ ok: true, id: target })
    }
    const { data, error } = await dbInsert('lab_recipes', { ...row, created_by: who })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'recipe_create', entity_type: 'lab_recipe', entity_id: (data as any)?.id,
      new_value: `${labNo}: ${recipe.map((r: any) => `${r.name} ${r.qty}`.trim()).join(', ')}`.slice(0, 400) })
    return NextResponse.json({ ok: true, id: (data as any)?.id })
  }

  if (action === 'delete_recipe') {
    const d = await requireAdmin(req); if (d) return d
    if (!id) return NextResponse.json({ ok: false, error: 'id required' }, { status: 400 })
    const { data: ex } = await dbSelect('lab_recipes', { id: `eq.${id}`, limit: '1' }, 'lab_no,recipe')
    const { error } = await dbDelete('lab_recipes', { id })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    await auditLog({ action: 'recipe_delete', entity_type: 'lab_recipe', entity_id: id,
      old_value: ex?.[0] ? `${ex[0].lab_no}: ${JSON.stringify(ex[0].recipe).slice(0, 300)}` : undefined })
    return NextResponse.json({ ok: true })
  }

  if (action === 'update_setting') {
    if (!payload.key) return NextResponse.json({ ok: false, error: 'key required' }, { status: 400 })
    const { error } = await sb('/lab_settings?on_conflict=key', {
      method: 'POST',
      body: JSON.stringify({ key: payload.key, value: payload.value, updated_at: new Date().toISOString() }),
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
    })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
