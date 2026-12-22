// GET /api/notices — the 🔔 bell in the menu bar: a short list of things that
// need attention, worked out from the database (the bell used to read an old
// browser copy that is no longer filled, so it always said "All clear").
import { NextRequest, NextResponse } from 'next/server'
import { guard, hasPage, isSheetOffice } from '@/lib/access'
import { LEAVE_APPROVE_PAGE } from '@/lib/leaveCover'
import { dbSelect, dbSelectAll } from '@/lib/supabase'
import { todayIST, addDaysYMD } from '@/lib/istDate'
import { canonicalCode } from '@/lib/processCodes'
import { buildHolidaySet, sundayOffFrom, cleaningPlanFrom, latestCleaningDue } from '@/lib/workdays'
import { labVisible } from '@/lib/scope'
import { loadGreigeMatch, reportRows, loadGreigeSettings } from '@/lib/greigeServer'
import { addHoursSkipping } from '@/lib/greigeMatch'
import { loadHolidaySet } from '@/lib/holidays'
import { imsSettingsFrom } from '@/lib/imsCalc'
const addDaysTxt = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)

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
    dbSelectAll<any>('orders', { status: 'not.in.(done,cancelled)', order: 'created_at.asc' },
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
    body: list(overdue.map((o: any) => o.order_number)), link: '/splitted-orders?dispatch=overdue' })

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

  // ⑤b hold: due to come off hold (unhold-on date reached) · put on hold in the last day ·
  //     1st batch waiting for approval (section40 columns — before the SQL nothing shows)
  if (factory) {
    try {
      const [{ data: hx }, { data: fx }] = await Promise.all([
        dbSelect<any>('orders', { status: 'eq.hold', limit: '500' }, 'id,order_number,hold_reason,hold_since,hold_until,supervisors(name)'),
        dbSelect<any>('orders', { needs_first_batch: 'is.true', status: 'not.in.(done,hold)', limit: '500' }, 'id,order_number,first_batch_state'),
      ])
      const due = (hx || []).filter((o: any) => o.hold_until && o.hold_until <= today)
      if (due.length) notes.push({ id: `unhold-${today}-${due.map((o: any) => o.order_number).join('-').slice(0, 60)}`, type: 'hold', urgent: true,
        title: due.length === 1 ? `${due[0].order_number} is due to come off hold` : `${due.length} orders due to come off hold`,
        body: list(due.map((o: any) => `${o.order_number} (${o.hold_reason || '—'})`)) + ' — Release hold or change the date', link: '/orders' })
      for (const o of (hx || []).filter((o: any) => o.hold_since && Date.now() - Date.parse(o.hold_since) < 86400000).slice(0, 5))
        notes.push({ id: `held-${o.id}-${o.hold_since}`, type: 'hold', urgent: false, title: `${o.order_number} put on hold`,
          body: [o.hold_reason, o.supervisors?.name, o.hold_until ? `unhold on ${o.hold_until.split('-').reverse().join('/')}` : ''].filter(Boolean).join(' · '), link: '/orders' })
      // supervisor re-assigned in the last day (both supervisors see it on the factory bell)
      const { data: ra } = await dbSelect<any>('order_changes', { field: 'eq.supervisor', created_at: `gte.${new Date(Date.now() - 86400000).toISOString()}`,
        order: 'created_at.desc', limit: '5' }, 'id,order_number,old_value,new_value,note')
      for (const c of ra || []) notes.push({ id: `reassign-${c.id}`, type: 'inbox', urgent: false,
        title: `${c.order_number} re-assigned: ${c.old_value} → ${c.new_value}`, body: c.note || '', link: '/orders' })
      const waitIds = (fx || []).filter((o: any) => o.first_batch_state !== 'approved')
      if (waitIds.length) {
        const { data: fb } = await dbSelect<any>('batches', { order_id: `in.(${waitIds.map((o: any) => o.id).join(',')})`, limit: '2000' }, 'order_id')
        const split = new Set((fb || []).map((b: any) => b.order_id))
        const waiting = waitIds.filter((o: any) => split.has(o.id))
        if (waiting.length) notes.push({ id: `first-${waiting.map((o: any) => o.order_number).join('-').slice(0, 60)}`, type: 'inbox', urgent: false,
          title: `${waiting.length} order${waiting.length > 1 ? 's' : ''}: 1st batch waiting for approval`, body: list(waiting.map((o: any) => o.order_number)), link: '/orders' })
      }
    } catch { /* the bell must still open */ }
  }

  // ⑤c running batches the Date Calculator has not planned yet (sent without a date — First Process unblocked)
  if (factory) {
    try {
      const { data: run } = await dbSelect<any>('batches', { status: 'eq.in-process', limit: '5000' }, 'id,batch_id')
      if (run?.length) {
        const { data: dps } = await dbSelectAll<any>('batch_date_plans', {}, 'batch_id,d_finaldispatch,d_dispatch')
        const planned = new Set((dps || []).filter((d: any) => d.d_finaldispatch || d.d_dispatch).map((d: any) => d.batch_id))
        const nd = run.filter((b: any) => !planned.has(b.id))
        if (nd.length) notes.push({ id: `nodate-${nd.length}-${nd[0].batch_id}`, type: 'overdue', urgent: false,
          title: `${nd.length} running batch${nd.length > 1 ? 'es have' : ' has'} no planned date`,
          body: list(nd.map((b: any) => b.batch_id)) + ' — generate in Date Calculator', link: '/date-calculator' })
      }
    } catch { /* the bell must still open */ }
  }

  // ⑤d Date Calculator: machine dates moved since the dates were made → "Needs update"
  if (factory) {
    try {
      const { data: dps, error } = await dbSelectAll<any>('batch_date_plans', { plan_src: 'not.is.null' }, 'batch_id,plan_src')
      if (!error && dps?.length) {
        const { data: bs } = await dbSelectAll<any>('batches', { status: 'not.in.(done,written-off,reprocessed,repairing)' }, 'id,batch_id,date_calc_plan,batch_processes(process_code,status)')
        const byId = new Map((bs || []).map((b: any) => [b.id, b]))
        const moved: string[] = []
        for (const dp of dps) {
          const b: any = byId.get(dp.batch_id)
          if (!b) continue
          const dates = b.date_calc_plan?.byProcessDates || {}, nums = b.date_calc_plan?.byProcess || {}
          const m = (dp.plan_src?.m || {}) as Record<string, string>
          // a step already done keeps its plan — only open machine steps count
          const doneSet = new Set(((b.batch_processes || []) as any[]).filter(x => x.status === 'done' || x.status === 'fob').map(x => canonicalCode(String(x.process_code))))
          if (Object.entries(m).some(([c, v]) => !doneSet.has(c) && (!(Number(nums[c]) > 0) || String(v).split('|')[1] !== String(dates[c] || '').slice(0, 10)))) moved.push(b.batch_id)
        }
        if (moved.length) notes.push({ id: `dc-update-${moved.length}-${moved[0]}`, type: 'overdue', urgent: false,
          title: `📅 ${moved.length} batch${moved.length > 1 ? 'es need' : ' needs'} new dates`,
          body: list(moved) + ' — machine dates moved · 🔄 Update in Date Calculator', link: '/date-calculator?tab=update' })
      }
    } catch { /* section46 not run yet */ }
  }

  // ⑥ repairs waiting to be split
  const repairs = rRes.data || []
  if (repairs.length) notes.push({ id: 'repair', type: 'repair', urgent: false,
    title: `${repairs.length} Repairing Order${repairs.length > 1 ? 's' : ''} Pending`, body: 'Waiting to be split / assigned', link: '/repairing-order' })

  // ⑥b Lab / Greige rechecks asked from the supervisor page (section49):
  //     waiting → users of the Lab / Greige pages · answered in the last day → users of the supervisor pages
  if (me && factory) {
    try {
      const { data: rcs } = await dbSelect<any>('order_rechecks', { status: 'in.(open,fail,done)', order: 'asked_at.desc', limit: '300' }, 'id,order_id,kind,status,result,answered_at')
      const ord = new Map(orders.map((o: any) => [o.id, o]))
      const no = (r: any) => ord.get(r.order_id)?.order_number || 'order'
      for (const [kind, page, link, name] of [['lab', '/lab', '/lab/inhouse-recheck', 'Lab'], ['greige', '/greige', '/greige/recheck', 'Greige']] as const) {
        const open = (rcs || []).filter((r: any) => r.kind === kind && r.status === 'open')
        if (open.length && hasPage(me, [page], 'view')) notes.push({ id: `recheck-${kind}-${open.length}-${open[0].id}`, type: kind === 'lab' ? 'lab' : 'inbox', urgent: true,
          title: `${open.length} ${name} recheck${open.length > 1 ? 's' : ''} asked by supervisors`, body: list(open.map(no)), link })
      }
      if (hasPage(me, ['/supervisor'], 'view')) {
        const since = new Date(Date.now() - 86400000).toISOString()
        for (const r of (rcs || []).filter((r: any) => r.status !== 'open' && r.answered_at && r.answered_at > since).slice(0, 10)) {
          const o: any = ord.get(r.order_id)
          if (!o) continue
          const bad = r.status === 'fail'
          notes.push({ id: `recheck-ans-${r.id}-${r.status}`, type: bad ? 'hold' : 'inbox', urgent: bad,
            title: `${r.kind === 'lab' ? 'Lab recheck done' : bad ? 'Greige recheck FAILED' : 'Greige recheck OK'} — ${o.order_number}`,
            body: [o.supervisors?.name, r.result].filter(Boolean).join(' · '), link: o.supervisor_id ? `/supervisor/${o.supervisor_id}` : '/orders' })
        }
      }
    } catch { /* table not made yet (section49) */ }
  }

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

  // Greige steps waiting for this person (Greige — Lot no. allocation / ERP entry / Sikka on greige), not for admins
  if (me && factory && !me.isAdmin) {
    const mine = ([['lot', '/greige/lot-allocation', 'lot no.'], ['erp', '/greige/erp-entry', 'ERP entry'], ['sikka', '/greige/sikka', 'Sikka']] as const)
      .filter(([, page]) => hasPage(me, [page], 'edit'))
    if (mine.length) try {
      const [{ data: ge }, st, off] = await Promise.all([
        dbSelectAll<any>('greige_entries', { or: '(lot_done_at.is.null,erp_done_at.is.null,sikka_done_at.is.null)' }, 'id,challan_no,created_at,lot_done_at,erp_done_at,sikka_done_at'),
        loadGreigeSettings(), loadHolidaySet(null),
      ])
      const hrs = { lot: st.lotHours, erp: st.erpHours, sikka: st.sikkaHours }
      for (const [step, , label] of mine) {
        const wait = (ge || []).filter((e: any) => !e[`${step}_done_at`] && (step === 'lot' || e.lot_done_at))
        if (!wait.length) continue
        const late = wait.filter((e: any) => addHoursSkipping(e.created_at, hrs[step], off) < Date.now()).length
        notes.push({ id: `greige-step-${step}-${wait.length}-${late}`, type: 'inbox', urgent: late > 0,
          title: `${wait.length} Greige entr${wait.length > 1 ? 'ies' : 'y'} waiting for your ${label}${late ? ` · ${late} late` : ''}`,
          body: list(wait.map((e: any) => e.challan_no)), link: '/greige/register' })
      }
    } catch { /* section50 not run yet */ }
  }

  // Greige → Orders without Greige lot (section50): open rows, for logins that have the page
  if (me && factory && hasPage(me, ['/greige/no-lot'], 'view')) {
    try {
      const w = await loadGreigeMatch(null)
      if (w.ok) {
        const open = reportRows(w.orders, w.byOrder, w.notes, w.settings.checkFrom).filter(r => r.tab === 'open')
        if (open.length) notes.push({ id: `greige-nolot-${open.length}-${open[0].order_id}`, type: 'inbox', urgent: false,
          title: `${open.length} order${open.length > 1 ? 's' : ''} without Greige lot`, body: list(open.map(r => `${r.order_number} (${r.lot_no || 'no lot'})`)), link: '/greige/no-lot' })
      }
    } catch { /* section50 not run yet */ }
  }

  // Colour Store IMS: today's stock report not uploaded by the alert hour (working days only; settings 'ims')
  if (me && !me.isParty && hasPage(me, ['/inventory/colour-store-ims'], 'view')) {
    try {
      const { data: st } = await dbSelect<any>('settings', { key: 'eq.ims', limit: '1' }, 'value')
      const ims = imsSettingsFrom(st?.[0]?.value)
      const hourIST = (new Date().getUTCHours() + 5 + (new Date().getUTCMinutes() >= 30 ? 1 : 0)) % 24   // IST = UTC+5:30
      if (hourIST >= ims.alertHour && !(await loadHolidaySet(null)).has(today)) {
        const { data: last } = await dbSelect<any>('colour_store_stock', { order: 'stock_date.desc', limit: '1' }, 'stock_date')
        const lastDay = last?.[0]?.stock_date ? String(last[0].stock_date).slice(0, 10) : null
        if (lastDay && lastDay < today) notes.push({ id: `ims-upload-${today}`, type: 'overdue', urgent: false,
          title: "Today's colour store stock not uploaded", body: `Last upload ${lastDay.slice(8, 10)}/${lastDay.slice(5, 7)}/${lastDay.slice(0, 4)}`, link: '/inventory/colour-store-ims' })
      }
    } catch { /* the bell must still open */ }
  }

  // Colour Store IMS → Bought in excess on the latest upload (admins): previous upload above MAX, this upload higher
  if (me?.isAdmin) {
    try {
      const { data: days } = await dbSelect<any>('colour_store_stock', { order: 'stock_date.desc', limit: '1' }, 'stock_date')
      const last = days?.[0]?.stock_date ? String(days[0].stock_date).slice(0, 10) : null
      if (last && last >= addDaysYMD(today, -3)) {
        const { data: prevD } = await dbSelect<any>('colour_store_stock', { stock_date: `lt.${last}`, order: 'stock_date.desc', limit: '1' }, 'stock_date')
        const prev = prevD?.[0]?.stock_date ? String(prevD[0].stock_date).slice(0, 10) : null
        if (prev) {
          const [{ data: chem }, { data: two }] = await Promise.all([
            dbSelect<any>('colour_chemicals', { limit: '5000' }, 'name,lead_time,safety_factor,avg_daily_consumption'),
            dbSelectAll<any>('colour_store_stock', { stock_date: `in.(${prev},${last})` }, 'name,stock_date,stock_qty'),
          ])
          const key = (v: any) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
          const maxOf: Record<string, number> = {}
          for (const c of chem || []) { const m = Number(c.lead_time) * Number(c.safety_factor) * Number(c.avg_daily_consumption); if (m > 0) maxOf[key(c.name)] = m }
          const kg: Record<string, Record<string, number>> = {}, nameOf: Record<string, string> = {}
          for (const r of two || []) { const k = key(r.name); (kg[k] ||= {})[String(r.stock_date).slice(0, 10)] = (Number(r.stock_qty) || 0) / 1000; nameOf[k] = r.name }
          const hits = Object.keys(kg).filter(k => maxOf[k] && kg[k][prev] > maxOf[k] && (kg[k][last] ?? 0) > kg[k][prev] + 0.0005)
          if (hits.length) notes.push({ id: `ims-excess-${last}-${hits.length}`, type: 'overdue', urgent: false,
            title: `${hits.length} item${hits.length > 1 ? 's' : ''} bought in excess on ${last.slice(8, 10)}/${last.slice(5, 7)}`,
            body: list(hits.map(k => `${nameOf[k]} (+${Math.round((kg[k][last] - kg[k][prev]) * 10) / 10} kg)`)), link: '/inventory/colour-store-ims' })
        }
      }
    } catch { /* the bell must still open */ }
  }

  // Greige Open: batches past their planned date (logins that have the page)
  if (me && !me.isParty && hasPage(me, ['/greige/open'], 'view')) {
    try {
      const { data: late } = await dbSelect<any>('greige_open', { done_at: 'is.null', planned_date: `lt.${today}`, limit: '500' }, 'id')
      if (late?.length) notes.push({ id: `greige-open-late-${late.length}`, type: 'overdue', urgent: false,
        title: `${late.length} batch${late.length > 1 ? 'es' : ''} late in Greige Open`, body: 'Planned date passed, not done yet', link: '/greige/open' })
    } catch { /* table not made yet (section44) */ }
  }

  // 🧹 Machine cleaning due today / overdue (logins that have the machine sheets)
  if (me && !me.isParty && hasPage(me, ['/machines'], 'view')) {
    try {
      const { data: ms, error } = await dbSelect<any>('machines', { cleaning_days: 'not.is.null', limit: '500' }, 'id,name,cleaning_days,cleaning_hours')
      if (!error && ms?.length) {
        const [{ data: hol }, { data: fs }, { data: logs }] = await Promise.all([
          dbSelectAll<any>('holidays', { order: 'holiday_date.asc' }, 'holiday_date,machine_id'),
          dbSelect<any>('settings', { key: 'eq.factory', limit: '1' }, 'value'),
          dbSelect<any>('machine_cleanings', { due_date: `gte.${addDaysTxt(today, -20)}`, limit: '2000' }, 'machine_id,due_date'),
        ])
        const factory = fs?.[0]?.value
        const done = new Set((logs || []).map((l: any) => `${l.machine_id}|${String(l.due_date).slice(0, 10)}`))
        const dueToday: string[] = [], overdue: string[] = []
        for (const m of ms) {
          const plan = cleaningPlanFrom(m, factory)
          if (!plan) continue
          const set = buildHolidaySet((hol || []).filter((h: any) => !h.machine_id || h.machine_id === m.id), sundayOffFrom(factory))
          const due = latestCleaningDue(plan, today, set)
          if (!due || done.has(`${m.id}|${due}`)) continue
          ;(due === today ? dueToday : overdue).push(due === today ? m.name : `${m.name} (since ${due.slice(8, 10)}/${due.slice(5, 7)})`)
        }
        if (dueToday.length) notes.push({ id: `cleaning-today-${today}-${dueToday.length}`, type: 'repair', urgent: false,
          title: `🧹 ${dueToday.length} machine${dueToday.length > 1 ? 's' : ''} due for cleaning today`, body: dueToday.slice(0, 8).join(' · '), link: '/machines' })
        if (overdue.length) notes.push({ id: `cleaning-overdue-${today}-${overdue.length}`, type: 'overdue', urgent: false,
          title: `🧹 Cleaning overdue on ${overdue.length} machine${overdue.length > 1 ? 's' : ''}`, body: overdue.slice(0, 8).join(' · '), link: '/machines' })
      }
    } catch { /* columns / table not made yet (section45) */ }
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
  // the office put one of their orders on hold / took it off / decided its 1st batch (Order Changes, last 3 days)
  const orderNotes: Notice[] = []
  try {
    const { data: mine } = await dbSelect<any>('order_sheet_rows', { sheet_id: `in.(${sheets.map(s => `"${s.replace(/"/g, '')}"`).join(',')})`,
      order_number: 'not.is.null', order: 'received_at.desc', limit: '400' }, 'sheet_id,order_number')
    const sheetOf: Record<string, string> = {}
    for (const r of mine || []) if (r.order_number && !sheetOf[r.order_number]) sheetOf[r.order_number] = r.sheet_id
    const nos = Object.keys(sheetOf)
    if (nos.length) {
      const { data: ch } = await dbSelect<any>('order_changes', { order_number: `in.(${nos.map(n => `"${n.replace(/"/g, '')}"`).join(',')})`,
        field: 'in.(hold,first_batch,cancel)', source: 'eq.office', created_at: `gte.${since}`, order: 'created_at.desc', limit: '30' },
        'id,order_number,field,new_value,note,created_at')
      for (const c of ch || []) {
        const link = `/sheet?id=${encodeURIComponent(sheetOf[c.order_number])}`
        const nv = String(c.new_value || '')
        if (c.field === 'cancel') {
          orderNotes.push({ id: `och-${c.id}`, type: 'hold', urgent: true,
            title: nv.startsWith('Order cancelled') ? `Order ${c.order_number} cancelled` : `Order ${c.order_number}: part cancelled`,
            body: [nv, c.note].filter(Boolean).join(' — '), link })
        } else if (c.field === 'hold') {
          const on = nv.startsWith('On hold')
          orderNotes.push({ id: `och-${c.id}`, type: 'hold', urgent: on, title: on ? `Order ${c.order_number} put on hold` : `Order ${c.order_number} taken off hold`,
            body: [on ? nv.replace(/^On hold( — )?/, '') : '', c.note].filter(Boolean).join(' — '), link })
        } else {
          const ok = nv === 'Approved'
          orderNotes.push({ id: `och-${c.id}`, type: ok ? 'inbox' : 'hold', urgent: !ok,
            title: ok ? `1st batch of ${c.order_number} approved` : `1st batch of ${c.order_number} not OK`,
            body: [ok ? '' : nv.replace(/^Not OK( — )?/, ''), c.note].filter(Boolean).join(' — '), link })
        }
      }
    }
  } catch { /* the bell must still open */ }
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
  }).concat(orderNotes)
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
