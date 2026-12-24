'use client'
// The Order Timeline page was removed (Dec 2026): a read-only bar chart of the
// orders' planned dates. The same dates are on Splitted Orders (DELIVERY column
// and the Dispatch filter — Overdue · Due in 7 days · No date) and on the Date
// Calculator. Old links to /timeline land on Splitted Orders.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function TimelineRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/splitted-orders') }, [router])
  return null
}
