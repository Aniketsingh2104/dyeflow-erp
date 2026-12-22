'use client'
// /batches/<batch code or id> — Batch Trace of one batch (components/BatchTrace.tsx)
import { useParams } from 'next/navigation'
import BatchTrace from '@/components/BatchTrace'
export default function BatchTracePage() {
  const params = useParams()
  return <BatchTrace q={decodeURIComponent(String(params?.batchId || '')).trim()} />
}
