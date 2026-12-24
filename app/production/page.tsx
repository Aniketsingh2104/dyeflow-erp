'use client'
// The Production Kanban page was removed (Dec 2026): it was a read-only copy of
// FMS Overview (batches at each process) and Splitted Orders (every batch with
// its stage, machine and dates), and its dispatch colours read a date that no
// order has. Old links to /production land on FMS Overview.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function ProductionRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/fms') }, [router])
  return null
}
