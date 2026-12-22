'use client'
// The Delivery Tracker page was removed (Dec 2026): Splitted Orders has the
// dispatch date (DELIVERY column) and a Dispatch filter — Overdue · Due in 7 days ·
// No date. Old links to /delivery land there with Overdue picked.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function DeliveryRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/splitted-orders?dispatch=overdue') }, [router])
  return null
}
