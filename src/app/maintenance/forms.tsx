'use client'
import { useActionState, useEffect, useRef } from 'react'
import { type Result } from './actions'

export function SignInForm({ action }: { action: (state: Result, form: FormData) => Promise<Result> }) {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  return <form action={run}>
    <p><label>Maintenance code <input name="code" type="password" autoComplete="off" required /></label> <button disabled={busy}>Open</button></p>
    <p role="status">{result.error}</p>
  </form>
}

// The server action itself goes to useActionState, so the form also works without JavaScript.
export function ActionForm({ action, label, busyLabel }: { action: (state: Result, form: FormData) => Promise<Result>; label: string; busyLabel: string }) {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.error) message.current?.focus() }, [result]) // the person who pressed the button hears what happened
  return <form action={run}>
    <button disabled={busy}>{busy ? busyLabel : label}</button>
    <p role="status" tabIndex={-1} ref={message}>{result.error}</p>
  </form>
}
