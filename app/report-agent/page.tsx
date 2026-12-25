'use client'
// The Report Agent page was removed (Dec 2026): its ready-made lists are now
// the AI Assistant page (Lists) — click a list or type a question. Old links
// to /report-agent land there.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
export default function ReportAgentRedirect() {
  const router = useRouter()
  useEffect(() => { router.replace('/ai-assistant') }, [router])
  return null
}
