'use client'
import { useActionState, useEffect, useRef, type ReactNode } from 'react'
import { ASLEEP, useSlow } from '../slow'
import { askForCode, enterCode, enterRecoveryCode, makeAdministrator, signOut, pressRecoveryButton, type Result } from './actions'

type Run = (state: Result, form: FormData) => Promise<Result>
// A finished sign-in or sign-out reloads the page; the server action itself goes to the form, so it also works without JavaScript.
// `next`: where a finished form goes. The setup wizard reuses these forms and goes back to /setup (its cookie is private to that path).
function useForm(action: Run, next = '/sign-in') {
  const [result, run, busy] = useActionState<Result, FormData>(action, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.done) window.location.assign(next); else if (result.error) message.current?.focus() }, [result, next])
  return { result, run, busy, message }
}
function Status({ result, message, busy }: { result: Result; message: React.RefObject<HTMLParagraphElement | null>; busy: boolean }) {
  const slow = useSlow(busy)
  return <p role="status" tabIndex={-1} ref={message}>{busy ? <>Working…{slow && ASLEEP}</> : (result.error ?? result.message)}</p>
}

export function AskForm({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(askForCode, next)
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <p><label>Email address <input name="email" type="email" autoComplete="email" maxLength={120} required /></label> <button aria-disabled={busy || undefined}>Send me a code</button></p>
    <Status result={result} message={message} busy={busy} />
  </form>
}
export function CodeForm({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(enterCode, next)
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <p><label>Code from the email <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} required /></label> <button aria-disabled={busy || undefined}>Sign in</button></p>
    <Status result={result} message={message} busy={busy} />
  </form>
}
export function RecoveryButton({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(pressRecoveryButton, next)
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}><p><button aria-disabled={busy || undefined}>I made the file</button></p><Status result={result} message={message} busy={busy} /></form>
}
export function RecoveryCodeForm({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(enterRecoveryCode, next)
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <p><label>Recovery code <input name="code" autoComplete="one-time-code" maxLength={40} required /></label> <button aria-disabled={busy || undefined}>Use the recovery code</button></p>
    <Status result={result} message={message} busy={busy} />
  </form>
}
export function SignOutForm() {
  const { run, busy } = useForm(signOut)
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}><button aria-disabled={busy || undefined}>Sign out</button></form>
}
export function AdministratorForm({ email, children, next }: { email: string; children?: ReactNode; next?: string }) {
  const { result, run, busy, message } = useForm(makeAdministrator, next)
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    {children}
    <input type="hidden" name="email" value={email} />
    <p><button aria-disabled={busy || undefined}>Make {email} the Administrator</button></p>
    <Status result={result} message={message} busy={busy} />
  </form>
}
