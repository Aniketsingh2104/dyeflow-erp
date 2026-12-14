/**
 * /api/mail-log — Setup → Mail Log (admin only). The log is written by
 * lib/mailer.ts; nothing here changes a row.
 *
 * GET  ?view=switches                       switches + kinds + whether mail is set up
 * GET  ?page&size&q&from&to&status&kind     the log, newest first (size+1 read to know if there is a next page)
 * GET  ?id=                                 one mail in full, with its text
 * POST { action: 'switch', all }            master switch
 * POST { action: 'switch', kind, enabled }  one kind
 * POST { action: 'recipients', kind, list } who gets a mail that has a fixed list (Monthly report)
 * POST { action: 'test', to }               a test mail (only while the master switch is ON)
 */
import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/access'
import { dbSelect, auditLog } from '@/lib/supabase'
import { MAIL_KINDS, mailSwitches, setMailSwitch, mailConfigured, sendMail, mailHtml, cleanList } from '@/lib/mailer'

const NEED = 'The Mail Log needs the database update — run dyeflow-section34-mail-and-lab-dispatch.sql in Supabase first.'
const noTable = (e: string) => /mail_log/i.test(e) && /(does not exist|not find|schema cache)/i.test(e)

async function switchesView() {
  const s = await mailSwitches()
  return { ok: true, all: s.all, recipients: s.recipients, mail: mailConfigured(),
    kinds: MAIL_KINDS.map(k => ({ ...k, on: s.kinds[k.key], sends: s.all && s.kinds[k.key] })) }
}

export async function GET(req: NextRequest) {
  const g = await guard(req, 'mail-log', 'GET'); if (g.deny) return g.deny
  const sp = new URL(req.url).searchParams
  if (sp.get('view') === 'switches') return NextResponse.json(await switchesView())
  const id = sp.get('id')
  if (id) {
    const { data, error } = await dbSelect<any>('mail_log', { id: `eq.${parseInt(id) || 0}`, limit: '1' })
    if (error) return NextResponse.json({ ok: false, error: noTable(error) ? NEED : error }, { status: 500 })
    if (!data?.[0]) return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 })
    return NextResponse.json({ ok: true, row: data[0] })
  }
  const size = Math.min(200, Math.max(10, parseInt(sp.get('size') || '50') || 50))
  const page = Math.max(1, parseInt(sp.get('page') || '1') || 1)
  const q: Record<string, string> = { order: 'sent_at.desc,id.desc', limit: String(size + 1), offset: String((page - 1) * size) }
  const status = sp.get('status'); if (status === 'SENT' || status === 'FAILED') q.status = `eq.${status}`
  const kind = sp.get('kind'); if (kind) q.switch_key = `eq.${kind.replace(/[^a-z_]/g, '')}`
  const IST = 5.5 * 3600000
  const day = (v: string | null) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? Date.parse(v + 'T00:00:00Z') - IST : null
  const f = day(sp.get('from')), t = day(sp.get('to'))
  const and: string[] = []
  if (f !== null) and.push(`sent_at.gte.${new Date(f).toISOString()}`)
  if (t !== null) and.push(`sent_at.lt.${new Date(t + 86400000).toISOString()}`)
  if (and.length) q.and = `(${and.join(',')})`
  const text = String(sp.get('q') || '').replace(/[(),*%]/g, ' ').trim().slice(0, 80)
  if (text) q.or = `(${['to_addresses', 'subject', 'record', 'party', 'kind', 'error', 'sent_by'].map(c => `${c}.ilike.*${text}*`).join(',')})`
  const { data, error } = await dbSelect<any>('mail_log', q, 'id,sent_at,status,kind,switch_key,screen,record,party,to_addresses,subject,provider,error,sent_by')
  if (error) return NextResponse.json({ ok: false, error: noTable(error) ? NEED : error }, { status: noTable(error) ? 503 : 500 })
  const rows = data || []
  return NextResponse.json({ ok: true, rows: rows.slice(0, size), page, size, hasNext: rows.length > size })
}

export async function POST(req: NextRequest) {
  const g = await guard(req, 'mail-log', 'POST'); if (g.deny) return g.deny
  const b = await req.json().catch(() => ({}))
  const me = g.user?.username || null
  try {
    if (b.action === 'switch') {
      if (typeof b.all === 'boolean') {
        await setMailSwitch({ all: b.all })
        await auditLog({ action: 'mail_switch', entity_type: 'mail', entity_id: 'ALL', new_value: b.all ? 'ON' : 'OFF' })
      } else {
        const k = MAIL_KINDS.find(x => x.key === b.kind)
        if (!k) return NextResponse.json({ ok: false, error: 'Unknown kind of mail.' }, { status: 400 })
        await setMailSwitch({ kind: k.key, enabled: b.enabled })
        await auditLog({ action: 'mail_switch', entity_type: 'mail', entity_id: k.key, new_value: b.enabled ? 'ON' : 'OFF', note: k.label })
      }
      return NextResponse.json(await switchesView())
    }
    if (b.action === 'recipients') {
      const list = cleanList(b.list)
      await setMailSwitch({ recipients: { kind: String(b.kind), list } })
      await auditLog({ action: 'mail_recipients', entity_type: 'mail', entity_id: String(b.kind), new_value: list.join(', ').slice(0, 300) })
      return NextResponse.json(await switchesView())
    }
    if (b.action === 'test') {
      const to = cleanList([b.to])
      if (!to.length) return NextResponse.json({ ok: false, error: 'Type a valid email address.' }, { status: 400 })
      await sendMail({ to, subject: 'DyeFlow test mail',
        html: mailHtml({ title: 'Test mail from DyeFlow', intro: `This is a test mail sent from Setup → Mail Log by ${me || 'admin'}.\nIf you can read this, DyeFlow can send mail.` }),
        log: { kind: 'Test mail', switch: null, screen: 'Mail Log', by: me } })
      return NextResponse.json({ ok: true })
    }
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || String(e), mailOff: !!e?.mailOff }, { status: e?.mailOff ? 409 : 400 })
  }
  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 })
}
