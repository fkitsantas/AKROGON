'use client'
import { useActionState, type ReactNode } from 'react'
import type { Result } from './actions'

// One form for every office action. It works without JavaScript: the browser posts the form, and the page comes back with the answer in it.
export function ActionForm({ action, label, children }: { action: (previous: Result, form: FormData) => Promise<Result>; label: string; children?: ReactNode }) {
  const [state, run, busy] = useActionState(action, {} as Result)
  return <form action={run}>
    {children}
    <button disabled={busy}>{busy ? 'Working…' : label}</button>
    {state.error && <p role="alert"><strong>{state.error}</strong></p>}
    {state.ok && <p role="status">{state.ok}{state.id && <> <a href={`/offices/${state.id}`}>Open it</a></>}</p>}
  </form>
}
