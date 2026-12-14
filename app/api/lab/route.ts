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
import { indentPeopleAndParty, visibleLab, requestVisible, withDispatch, DISPATCH_LINK_DAYS, noDispatchTable, workdays, labNumberIndex, notYours, UNIT_ACTIONS, EDIT_PAGE, canEditRequests, noEditRight, CANCEL_REASONS, withOpenIssues, confirmReady, insertWithNextId, LabCtx, withPartyDispatch, PARTY_MODES, noPartyTable } from '@/lib/lab/server'
import { run as indents } from '@/lib/lab/actions/indents'
import { run as edit } from '@/lib/lab/actions/edit'
import { run as requests } from '@/lib/lab/actions/requests'
import { run as dispatch } from '@/lib/lab/actions/dispatch'
import { run as issues } from '@/lib/lab/actions/issues'
import { run as recipes } from '@/lib/lab/actions/recipes'

// The Lab API. GET reads; POST { action, … } changes. Each area of POST actions lives in its own file
// (lib/lab/actions/*.ts) and the shared helpers in lib/lab/server.ts — D5, so a change in one area
// can't break another. Who may call what: lib/access.ts POLICY 'lab' + the Data access checks below.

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
    // cancelled requests stay (red) on Lab Requested until Lab clicks Seen
    if (view === 'requested') { query.confirmed = 'not.is.true'; query.or = '(cancelled.not.is.true,cancel_seen_at.is.null)' }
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
  // ?type=cards&ids=LR-1,LR-2 → what the Lab dip cards print (E7): the request, its indent
  // person, and the link its QR code opens — the parcel's "Received" link while
  // that is still waiting (and valid), otherwise the request's own panel.
  if (type === 'cards') {
    const ids = String(searchParams.get('ids') || '').split(',').map(x => x.trim()).filter(x => /^LR-[\w-]+$/.test(x)).slice(0, 60)
    if (!ids.length) return NextResponse.json({ ok: false, error: 'No requests chosen.' }, { status: 400 })
    const { data: rs, error } = await dbSelect<any>('lab_requests', { id: `in.(${ids.map(x => `"${x}"`).join(',')})` })
    if (error) return NextResponse.json({ ok: false, error }, { status: 500 })
    const rows = (await withDispatch(rs || [])).filter((r: any) => !vis || vis.reqOk(r))
    const indIds = [...new Set(rows.map((r: any) => r.indent_id).filter(Boolean))] as string[]
    const { data: inds } = indIds.length ? await dbSelect<any>('lab_indents', { id: `in.(${indIds.map(x => `"${x}"`).join(',')})` }, 'id,request_given_by,branch,order_status') : { data: [] as any[] }
    const im = new Map((inds || []).map((i: any) => [i.id, i]))
    let tokens = new Map<string, string>()
    const dIds = [...new Set(rows.map((r: any) => r.dispatch_id).filter(Boolean))] as string[]
    if (dIds.length) {
      const { data: ds } = await dbSelect<any>('lab_dispatches', { id: `in.(${dIds.map(x => `"${x}"`).join(',')})` }, 'id,token_hash,token_expires_at,received_at')
      for (const d of ds || []) { const t = !d.received_at && currentToken('dispatch', d.id, d.token_expires_at, d.token_hash); if (t) tokens.set(d.id, t) }
    }
    const base = appUrl(req)
    const order = new Map(ids.map((x, i) => [x, i]))
    const cards = rows.sort((a: any, b: any) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)).map((r: any) => {
      const i: any = im.get(r.indent_id) || {}
      const fd = r.fms_data || {}
      const t = r.dispatch_id ? tokens.get(r.dispatch_id) : null
      return { id: r.id, indent_id: r.indent_id, unit: r.unit, party: r.party, quality: r.quality, shade: r.shade_pantone, yarn: r.yarn_design,
        light: r.light_source === 'Other' ? (r.light_source_other || 'Other') : r.light_source, fastness: r.fastness_type,
        labNo: fd.approvedLabNumber || (fd.labNumbers || []).join(', ') || null, approved: fd.labDecision === 'approved', chart: fd.chartNumber || null,
        person: i.request_given_by || null, branch: i.branch || null, date: fd.firstSubmissionAt || r.created_at,
        qr: t ? `${base}/lab-receive/${t}` : `${base}/lab/requested?open=${encodeURIComponent(r.id)}`, qrIs: t ? 'received' : 'request' }
    })
    return NextResponse.json({ ok: true, cards })
  }

  // ?type=party_candidates&id=LR-… → other lab dips of the SAME party that can go in
  // the same parcel to the party (made, not decided, not dispatched to the party yet)
  if (type === 'party_candidates') {
    const rid = String(searchParams.get('id') || '')
    const { data: me0 } = await dbSelect<any>('lab_requests', { id: `eq.${rid}`, limit: '1' }, 'id,party')
    const r0 = me0?.[0]
    if (!r0) return NextResponse.json({ ok: false, error: 'Request not found' }, { status: 404 })
    const { data, error } = await dbSelectAll<any>('lab_requests', { 'fms_data->>firstSubmissionAt': 'not.is.null', 'fms_data->>labDecision': 'is.null', cancelled: 'not.is.true', party_dispatch_id: 'is.null' },
      'id,indent_id,unit,party,quality,shade_pantone,dispatch_id,party_dispatch_id,fms_data')
    if (error) return NextResponse.json({ ok: false, error: noPartyTable(error) }, { status: 500 })
    const k = partyKey(r0.party)
    const list = await withDispatch((data || []).filter((r: any) => r.id !== rid && partyKey(r.party) === k && (!vis || vis.reqOk(r))))
    return NextResponse.json({ ok: true, data: list.map((r: any) => ({ id: r.id, shade: r.shade_pantone, quality: r.quality, unit: r.unit,
      labNo: r.fms_data?.approvedLabNumber || (r.fms_data?.labNumbers || []).join(', '), received: r._dispatch?.received_at || null, sent: r._dispatch?.sent_at || null })) })
  }

  // ?type=party_dispatches&from&to → Lab → Dispatch to Party: every parcel sent to a party
  // in the range (dispatch date) with its requests, and the lab dips still WAITING to go
  // (sent by Lab, not dispatched to the party yet). Needs the page (or admin); a unit login sees its own.
  if (type === 'party_dispatches') {
    if (!g.user?.isAdmin && !hasPage(g.user!, ['/lab/party-dispatch'], 'view')) return NextResponse.json({ ok: false, error: "You don't have the Dispatch to Party page." }, { status: 403 })
    const ymd = (v: string | null) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v! : ''
    const from = ymd(searchParams.get('from')) || new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10)
    const to = ymd(searchParams.get('to'))
    const IST = 5.5 * 3600000
    const and = [`dispatched_at.gte.${new Date(Date.parse(from + 'T00:00:00Z') - IST).toISOString()}`]
    if (to) and.push(`dispatched_at.lt.${new Date(Date.parse(to + 'T00:00:00Z') - IST + 86400000).toISOString()}`)
    const { data: pds, error } = await dbSelectAll<any>('lab_party_dispatches', { and: `(${and.join(',')})`, order: 'dispatched_at.desc' })
    if (error) return NextResponse.json({ ok: false, error: noPartyTable(error) }, { status: 500 })
    const pIds = (pds || []).map((d: any) => d.id)
    const inR: any[] = []
    for (let i = 0; i < pIds.length; i += 150) {
      const { data } = await dbSelect<any>('lab_requests', { party_dispatch_id: `in.(${pIds.slice(i, i + 150).map((x: string) => `"${x}"`).join(',')})` }, 'id,indent_id,unit,party,quality,shade_pantone,party_dispatch_id,fms_data')
      inR.push(...(data || []))
    }
    const okR = inR.filter((r: any) => !vis || vis.reqOk(r))
    const parcels = (pds || []).map((d: any) => ({ ...d, requests: okR.filter((r: any) => r.party_dispatch_id === d.id).map((r: any) => ({ id: r.id, indent_id: r.indent_id, unit: r.unit, quality: r.quality, shade: r.shade_pantone,
      labNo: r.fms_data?.approvedLabNumber || (r.fms_data?.labNumbers || []).join(', '), decision: r.fms_data?.labDecision || null })) })).filter((d: any) => d.requests.length)
    const { data: w } = await dbSelectAll<any>('lab_requests', { dispatch_id: 'not.is.null', party_dispatch_id: 'is.null', 'fms_data->>labDecision': 'is.null', cancelled: 'not.is.true' },
      'id,indent_id,unit,party,quality,shade_pantone,dispatch_id,party_dispatch_id,fms_data')
    const waiting = (await withDispatch((w || []).filter((r: any) => !vis || vis.reqOk(r)))).map((r: any) => ({ id: r.id, indent_id: r.indent_id, unit: r.unit, party: r.party, quality: r.quality, shade: r.shade_pantone,
      labNo: (r.fms_data?.labNumbers || []).join(', '), sent: r._dispatch?.sent_at || null, received: r._dispatch?.received_at || null, to: r._dispatch?.sent_to_name || null, branch: r._dispatch?.branch || null }))
    return NextResponse.json({ ok: true, parcels, waiting })
  }

  // ?type=flow → the Lab flow strip (new Lab look): how many requests are at each
  // step now and how many of them are late there. A unit login counts its own.
  if (type === 'flow') {
    const [rq, iss, st, wd, ind, appr] = await Promise.all([
      dbSelectAll<any>('lab_requests', { cancelled: 'not.is.true', 'fms_data->>labDecision': 'is.null' }),
      dbSelectAll<any>('lab_issues', { solved: 'not.is.true' }, 'id,request_id,status,created_at,last_message_at'),
      dbSelect<any>('lab_settings', {}), workdays(),
      dbSelectAll<any>('lab_indents', { closed: 'not.is.true' }, 'id'),
      dbSelectAll<any>('lab_requests', { 'fms_data->>labDecision': 'eq.approved' }, 'id,indent_id,unit,party'),
    ])
    if (rq.error) return NextResponse.json({ ok: false, error: rq.error }, { status: 500 })
    const settings: Record<string, string> = {}
    for (const r of st.data || []) settings[r.key] = r.value
    const { currentTask, workDaysFrom } = await import('@/lib/labPlan')
    const wdays = workDaysFrom(wd)
    let open = await withDispatch(rq.data || [])
    if (vis) open = open.filter(vis.reqOk)
    const issues = iss.data || []
    const now = Date.now()
    const stepOf = (r: any) => !r.confirmed ? 'requested' : !r.fms_data?.firstSubmissionAt ? 'fms' : !r._dispatch ? 'submitted' : !r._party ? 'sent' : 'party'
    const c: Record<string, { count: number; late: number }> = {}
    for (const r of open) {
      const k = stepOf(r); c[k] = c[k] || { count: 0, late: 0 }; c[k].count++
      const t = currentTask(r, issues, settings, wdays)
      if (t && now > t.planned.getTime()) c[k].late++
    }
    const g = (k: string) => c[k] || { count: 0, late: 0 }
    const steps = [
      { key: 'indent', title: 'Indent', page: '/lab/indent', count: vis ? (ind.data || []).filter((i: any) => vis.indents.has(i.id)).length : (ind.data || []).length, late: 0 },
      { key: 'requested', title: 'Lab Requested', page: '/lab/requested', ...g('requested') },
      { key: 'fms', title: 'Lab FMS', page: '/lab/fms', ...g('fms') },
      { key: 'submitted', title: 'Submitted', page: '/lab/submitted', ...g('submitted') },
      { key: 'sent', title: 'Lab dip sent', page: '/lab/submitted', ...g('sent') },
      { key: 'party', title: 'To party', page: '/lab/party-dispatch', ...g('party') },
      { key: 'approved', title: 'Approved', page: '/lab/approval', count: (appr.data || []).filter((r: any) => !vis || vis.reqOk(r)).length, late: 0 },
    ]
    return NextResponse.json({ ok: true, steps })
  }

  // ?type=mywork → "My work today" (E5): what is waiting on THIS person now.
  //   Lab login: every open request whose current step waits on Lab, grouped by step.
  //   Unit / party / branch login (Data access): issues to answer, parcels to confirm, recent decisions.
  if (type === 'mywork') {
    const [rq, iss, st, wd, canc] = await Promise.all([
      dbSelectAll<any>('lab_requests', { cancelled: 'not.is.true', 'fms_data->>labDecision': 'is.null', order: 'created_at.asc' }),
      dbSelectAll<any>('lab_issues', { solved: 'not.is.true' }, 'id,request_id,status,created_at,last_message_at'),
      dbSelect<any>('lab_settings', {}), workdays(),
      sc ? Promise.resolve({ data: [] as any[], error: null }) : dbSelect<any>('lab_requests', { cancelled: 'is.true', cancel_seen_at: 'is.null', limit: '200' }, 'id'),
    ])
    if (rq.error) return NextResponse.json({ ok: false, error: rq.error }, { status: 500 })
    const settings: Record<string, string> = {}
    for (const r of st.data || []) settings[r.key] = r.value
    const { currentTask, workDaysFrom } = await import('@/lib/labPlan')
    const wdays = workDaysFrom(wd)
    let open = await withDispatch(rq.data || [])
    if (vis) open = open.filter(vis.reqOk)
    const issues = (iss.data || []).filter((i: any) => open.some((r: any) => r.id === i.request_id))
    const now = Date.now()
    const item = (r: any, planned: Date | null, note?: string) => ({ id: r.id, party: r.party, shade: r.shade_pantone, unit: r.unit, planned: planned?.toISOString() || null, late: !!planned && now > planned.getTime(), note: note || null })
    const groups: { key: string; title: string; page: string; items: any[] }[] = []
    const push = (key: string, title: string, page: string, items: any[]) => { if (items.length) groups.push({ key, title, page, items: items.sort((a, b) => String(a.planned || '9').localeCompare(String(b.planned || '9'))) }) }
    if (!sc) {
      const by = new Map<string, any[]>()
      for (const r of open) {
        const t = currentTask(r, issues, settings, wdays)
        if (!t || t.waitingOn !== 'Lab') continue
        const k = t.stage.startsWith('Check-in') ? 'checkin' : t.stage.startsWith('Issue') ? 'issue' : t.stage.startsWith('Chart') ? 'chart' : t.stage.startsWith('1st') ? 'submission' : t.stage.startsWith('Lab dip not sent') ? 'send' : 'other'
        by.set(k, [...(by.get(k) || []), item(r, t.planned, t.stage)])
      }
      push('checkin', 'Check in: Sample Received / Parameters OK', '/lab/requested', by.get('checkin') || [])
      push('issue', 'Issues the unit has answered — read and solve', '/lab/with-issue', by.get('issue') || [])
      push('chart', 'Chart No + Delivery Date to enter', '/lab/fms', by.get('chart') || [])
      push('submission', '1st Submission (Lab Numbers) due', '/lab/fms', by.get('submission') || [])
      push('send', 'Lab dips to send', '/lab/submitted', by.get('send') || [])
      push('other', 'Other Lab steps', '/lab/pc-lab', by.get('other') || [])
      if ((canc.data || []).length) groups.unshift({ key: 'cancelled', title: 'Cancelled requests to see', page: '/lab/requested', items: (canc.data || []).map((c: any) => ({ id: c.id, party: null, shade: null, unit: null, planned: null, late: false, note: 'cancelled' })) })
    } else {
      const waiting = issues.filter((i: any) => i.status === 'open')
      push('answer', 'Lab issues waiting for your reply', '/lab/with-issue', waiting.map((i: any) => { const r = open.find((x: any) => x.id === i.request_id); return item(r, null, i.id) }))
      push('receive', 'Lab dips sent to you — tap Received when they arrive', '/lab/submitted',
        open.filter((r: any) => r._dispatch && !r._dispatch.received_at).map((r: any) => item(r, null, `${r._dispatch.id} · sent ${String(r._dispatch.sent_at).slice(0, 10).split('-').reverse().join('/')}`)))
      push('party', 'Lab dips received — send them to the party (🚚 Dispatch to Party)', '/lab/party-dispatch',
        open.filter((r: any) => r._dispatch && !r._party && 'party_dispatch_id' in r).map((r: any) => item(r, null, r._dispatch.received_at ? `received ${String(r._dispatch.received_at).slice(0, 10).split('-').reverse().join('/')}` : 'sent by Lab')))
      const since = new Date(now - 3 * 86400000).toISOString()
      const { data: dec } = await dbSelect<any>('lab_requests', { 'fms_data->>labDecisionAt': `gte.${since}`, order: 'created_at.desc', limit: '100' }, 'id,indent_id,unit,party,shade_pantone,fms_data')
      push('decided', 'Approved / rejected in the last 3 days', '/lab/approval',
        (dec || []).filter((r: any) => !vis || vis.reqOk(r)).map((r: any) => item(r, null, r.fms_data?.labDecision === 'approved' ? `approved · ${r.fms_data?.approvedLabNumber || ''}` : 'rejected')))
    }
    const stages = { requested: open.filter((r: any) => !r.confirmed).length, fms: open.filter((r: any) => r.confirmed && !r.fms_data?.firstSubmissionAt).length, submitted: open.filter((r: any) => r.fms_data?.firstSubmissionAt).length }
    return NextResponse.json({ ok: true, kind: sc ? 'unit' : 'lab', groups, stages })
  }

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
    const { data: hist } = await dbSelect<any>('audit_log', { entity_id: `eq.${id}`, entity_type: 'like.lab_*', order: 'created_at.desc', limit: '100' }, 'created_at,username,action,field,old_value,new_value,note')
    return NextResponse.json({ ok: true, request: rd, indent: ind.data?.[0] || null,
      issues: issues.map((i: any) => ({ ...i, reply_token_hash: undefined, messages: msgs.filter(m => m.issue_id === i.id) })),
      rechecks: kids.data || [], original: from.data?.[0] || null, settings, workdays: wd, history: hist || [] })
  }

  // Default (Lab Indent page): every indent + only the few request columns that
  // page needs (counts per indent, search, repeated shades) — not whole requests (D2)
  const [indentsRes, requestsRes] = await Promise.all([
    dbSelect('lab_indents', { order: 'created_at.desc' }),
    dbSelectAll('lab_requests', { order: 'created_at.desc' }, 'id,indent_id,unit,party,shade_pantone,cancelled,confirmed,created_at'),
  ])
  return NextResponse.json({
    ok: true,
    indents:  vis ? (indentsRes.data || []).filter((i: any) => vis.indents.has(i.id)) : (indentsRes.data || []),
    requests: vis ? (requestsRes.data || []).filter(vis.reqOk) : (requestsRes.data || []),
  })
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
    if ((action === 'edit_request' || action === 'cancel_request') && !(await requestVisible(sc, String(id || '')))) return notYours()
    if (action === 'reopen_indent' && !vis!.indents.has(String(id))) return notYours()
    if (action === 'party_dispatch' || action === 'undo_party_dispatch') {
      const all = [String(id || ''), ...(action === 'party_dispatch' && Array.isArray(payload.alsoIds) ? payload.alsoIds.map(String) : [])].filter(Boolean)
      for (const x of all) if (!(await requestVisible(sc, x))) return notYours()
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

  const ctx: LabCtx = { req, g0, action, id, payload, me, sc }
  for (const run of [indents, edit, requests, dispatch, issues, recipes]) {
    const res = await run(ctx)
    if (res) return res
  }

  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
