'use client'
// The Supervisors Overview page was removed (Dec 2026): each supervisor has
// their own sheet in the menu, and orders without a supervisor are assigned on
// Orders → New. Old links to /supervisor land on Orders.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function SupervisorOverviewRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/orders') }, [router])
  return null
}
