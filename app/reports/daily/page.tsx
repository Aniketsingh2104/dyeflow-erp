'use client'
// The Daily Summary page was removed (Dec 2026): Reports gives the same day
// (pick Today / Yesterday or any dates) with the right counts — every step
// marked done, India dates, Faulty and FOB — and has the WhatsApp summary.
// Old links to /reports/daily land on Reports with Today picked.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function DailyRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/reports?period=today') }, [router])
  return null
}
