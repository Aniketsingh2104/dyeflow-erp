'use client'
// The Shift Management page was removed (Dec 2026): a hand-typed shift logbook
// that was never used (no shift log was ever saved) and that nothing else read.
// Old links to /shifts land on the Dashboard. The shift_logs table stays, empty.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function ShiftsRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/') }, [router])
  return null
}
