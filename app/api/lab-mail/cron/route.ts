/**
 * GET /api/lab-mail/cron — Vercel cron (vercel.json), every day 03:30 UTC = 09:00 IST.
 *   · Morning summary to each unit head (switch "lab_morning") — working days only
 *     (Sundays when "Sunday is a holiday" is on, and Holiday Master holidays skipped).
 *   · Monthly Lab report (switch "lab_monthly") — on the 1st of the month, for the month before.
 *   · Lab data health check (D3) — every day; mail only when switch "lab_health" is ON.
 *   · Backup of every Lab table (D6) — every day, last 30 days kept.
 * Not behind login (proxy.ts); if CRON_SECRET is set on Vercel, only Vercel's
 * scheduler (Authorization: Bearer <secret>) may call it. Every switch is
 * checked inside lib/mailer.ts too — switched OFF, nothing goes.
 */
import { NextRequest, NextResponse } from 'next/server'
import crypto from 'node:crypto'
import { mailMorningSummaries } from '@/lib/labMail'
import { loadHolidaySet } from '@/lib/holidays'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return true
  const given = Buffer.from(req.headers.get('authorization') || '')
  const want = Buffer.from(`Bearer ${secret}`)
  return given.length === want.length && crypto.timingSafeEqual(given, want)
}

export async function GET(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ ok: false, error: 'Unauthorised' }, { status: 401 })
  const todayIST = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)
  const out: Record<string, any> = { ok: true, day: todayIST }
  try {
    const holidays = await loadHolidaySet(null)
    out.morning = holidays.has(todayIST) ? { skipped: 'holiday / Sunday' } : await mailMorningSummaries()
  } catch (e: any) { out.morning = { error: e?.message || String(e) } }
  try { const { healthJob } = await import('@/lib/labHealth'); out.health = await healthJob() } catch (e: any) { out.health = { error: e?.message || String(e) } }
  try { const { makeBackup } = await import('@/lib/labBackup'); out.backup = await makeBackup(todayIST) } catch (e: any) { out.backup = { error: e?.message || String(e) } }
  if (todayIST.endsWith('-01')) {
    try {
      const { mailMonthlyReport } = await import('@/lib/labReport')
      out.monthly = await mailMonthlyReport(todayIST)
    } catch (e: any) { out.monthly = { error: e?.message || String(e) } }
  }
  return NextResponse.json(out)
}
