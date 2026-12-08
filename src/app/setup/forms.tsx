'use client'
import { useActionState, useEffect, useRef, type ReactNode } from 'react'
import type { Result } from './actions'

type Run = (state: Result, form: FormData) => Promise<Result>
// One form of the wizard. The server action goes to useActionState, so the form also works without JavaScript (the page then shows
// where things stand). A finished step reloads the page, which shows the next one; an error is announced and takes the focus.
export function SetupForm({ action, label, busyLabel, children }: { action: Run; label: string; busyLabel?: string; children?: ReactNode }) {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (result.done) window.location.assign(result.next?.startsWith('/setup') || result.next?.startsWith('/settings') ? result.next : '/setup')
    else if (result.error) message.current?.focus()
  }, [result])
  return <form action={run}>
    {children}
    <p><button disabled={busy}>{busy ? (busyLabel ?? label) : label}</button></p>
    <p role="status" tabIndex={-1} ref={message}>{result.error}</p>
  </form>
}
