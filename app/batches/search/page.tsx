'use client'
// /batches/search — Batch Trace with the search box ready (?q= opens that search).
// The full list of batches is on Splitted Orders.
import { useEffect, useState } from 'react'
import BatchTrace from '@/components/BatchTrace'
export default function BatchSearchPage() {
  const [q, setQ] = useState<string | null>(null)
  useEffect(() => { setQ(new URLSearchParams(window.location.search).get('q')?.trim() || '') }, [])
  return q === null ? null : <BatchTrace q={q} />
}
