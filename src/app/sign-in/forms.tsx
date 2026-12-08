'use client'
import { useActionState, useEffect, useRef, type ReactNode } from 'react'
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
const Status = ({ result, message }: { result: Result; message: React.RefObject<HTMLParagraphElement | null> }) =>
  <p role="status" tabIndex={-1} ref={message}>{result.error ?? result.message}</p>

export function AskForm({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(askForCode, next)
  return <form action={run}>
    <p><label>Email address <input name="email" type="email" autoComplete="email" maxLength={120} required /></label> <button disabled={busy}>Send me a code</button></p>
    <Status result={result} message={message} />
  </form>
}
export function CodeForm({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(enterCode, next)
  return <form action={run}>
    <p><label>Code from the email <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} required /></label> <button disabled={busy}>Sign in</button></p>
    <Status result={result} message={message} />
  </form>
}
export function RecoveryButton({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(pressRecoveryButton, next)
  return <form action={run}><p><button disabled={busy}>I made the file</button></p><Status result={result} message={message} /></form>
}
export function RecoveryCodeForm({ next }: { next?: string } = {}) {
  const { result, run, busy, message } = useForm(enterRecoveryCode, next)
  return <form action={run}>
    <p><label>Recovery code <input name="code" autoComplete="one-time-code" maxLength={40} required /></label> <button disabled={busy}>Use the recovery code</button></p>
    <Status result={result} message={message} />
  </form>
}
export function SignOutForm() {
  const { run, busy } = useForm(signOut)
  return <form action={run}><button disabled={busy}>Sign out</button></form>
}
export function AdministratorForm({ email, children, next }: { email: string; children: ReactNode; next?: string }) {
  const { result, run, busy, message } = useForm(makeAdministrator, next)
  return <form action={run}>
    {children}
    <input type="hidden" name="email" value={email} />
    <p><button disabled={busy}>Make {email} the Administrator</button></p>
    <Status result={result} message={message} />
  </form>
}
