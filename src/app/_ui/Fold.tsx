'use client'
import { useEffect, useRef, type ReactNode } from 'react'

// Controls that are many on a phone: behind one button there, open on a wide window. Without JavaScript it is open (a details element). `closed`: whether it
// starts closed on a narrow window (it stays open when a filter is on, so that the person sees what narrows the list).
export function Fold({ summary, closed = true, children }: { summary: ReactNode; closed?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const narrow = window.matchMedia('(max-width:48em)')
    const set = () => { if (box.current) box.current.open = !narrow.matches || !closed }
    set()
    narrow.addEventListener('change', set)
    return () => narrow.removeEventListener('change', set)
  }, [closed])
  return <details ref={box} className="fold" open><summary>{summary}</summary>{children}</details>
}
