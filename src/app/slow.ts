import { useEffect, useState } from 'react'

// A host may stop the app when nobody uses it, so a button can wait for a start (9 seconds was seen for one page). Said only after a
// few seconds, so a quick answer never shows it, and added to the status text that a screen reader already reads, so it is read out once.
export const SLOW_MS = 3000
export const ASLEEP = ' The website may have been asleep. Waking it can take up to a minute.'

// Calls `onSlow` once after `ms`, and returns the way to cancel it.
export function startSlowTimer(onSlow: () => void, ms = SLOW_MS): () => void {
  const timer = setTimeout(onSlow, ms)
  return () => clearTimeout(timer)
}

/** True once `busy` has lasted SLOW_MS, and false again when it ends. Client only. */
export function useSlow(busy: boolean): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!busy) return
    const stop = startSlowTimer(() => setSlow(true))
    return () => { stop(); setSlow(false) } // cleared when the answer comes, and again for the next press
  }, [busy])
  return slow
}
