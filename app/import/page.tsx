'use client'
// The Import Orders (Excel) page was removed (Dec 2026): it was never used, and
// it made live orders straight from a file, past Pending Approvals. Orders come
// from Order Sheets (with approval) or "+ New order". Old links land on Orders.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function ImportRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/orders') }, [router])
  return null
}
