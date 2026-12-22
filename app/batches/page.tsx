'use client'
// The Batch Tracking page was removed (Dec 2026): Splitted Orders lists every
// batch with its route, stage, machine and actions. Old links to /batches land
// there. Batch Trace (/batches/search) and the batch detail page stay.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function BatchesRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/splitted-orders') }, [router])
  return null
}
