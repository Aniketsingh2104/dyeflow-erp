'use client'
// true on a narrow screen (phone): pages show cards instead of wide tables (E3)
import { useEffect, useState } from 'react'

export function useIsPhone(maxWidth = 700): boolean {
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${maxWidth}px)`)
    const on = () => setPhone(mq.matches)
    on(); mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [maxWidth])
  return phone
}
