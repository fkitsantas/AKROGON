'use client'
import { useEffect } from 'react'
import { say } from './say'

// The page area while the next page is made (loading.tsx of the members' group). It is drawn at once; a screen reader is told politely, but only if the wait
// lasts longer than a moment, so a quick move is not announced. The visible words are hidden from readers: the live region says them once.
export function Loading() {
  useEffect(() => {
    const timer = setTimeout(() => say('Loading the page'), 500)
    return () => clearTimeout(timer)
  }, [])
  return <p className="loading" aria-hidden="true">Loading…</p>
}
