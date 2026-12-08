'use client'
import { usePathname } from 'next/navigation'
import { useActionState, useEffect, useRef, type ReactNode } from 'react'
import { ActionButton } from '../_ui/ActionButton'
import { say } from '../_ui/say'
import { toast } from '../_ui/toast'
import type { Result } from './actions'

type Run = (previous: Result, form: FormData) => Promise<Result>
// One form for every act on a handover. It is a plain form that posts without JavaScript, and the page comes back with the answer in it.
// With JavaScript: the button says it is working, the answer is in a status beside the button (an error takes the focus, so it is read once), and
//  - `leave`: the form is inside a window (dialog); a success closes it and is said in the page's live region, because the form is gone after it;
//  - `after`: the id of the element that takes the focus after a success, for when the pressed button goes away;
//  - `undo`: a success is also a short message with Undo, which runs `undo.action` with `undo.fields`. The page always has its own way back as well.
// A refusal that is "sign in again" says so and links to this same page, which then offers the sign-in (the page checks how old the sign-in is).
export function Act({ action, label, working = 'Working…', className, leave, after, undo, children }: {
  action: Run; label: string; working?: string; className?: string; leave?: boolean; after?: string; children?: ReactNode
  undo?: { label: string; action: Run; fields: Record<string, string> }
}) {
  const [state, run] = useActionState<Result, FormData>(action, {})
  const here = usePathname()
  const form = useRef<HTMLFormElement>(null)
  const message = useRef<HTMLParagraphElement>(null)
  const last = useRef(state)
  useEffect(() => {
    if (last.current === state) return
    last.current = state
    if (state.error) { message.current?.focus(); return }
    if (!state.ok) return
    if (leave) { form.current?.closest('dialog')?.close(); say(state.ok) }
    if (after) document.getElementById(after)?.focus()
    if (undo) {
      const back = () => {
        const data = new FormData()
        for (const [name, value] of Object.entries(undo.fields)) data.set(name, value)
        void undo.action({}, data).then((result) => say(result.error ?? result.ok ?? 'Done.', !!result.error))
      }
      toast({ text: state.ok, undo: { label: undo.label, run: back } })
    }
  }, [state, leave, after, undo])
  return <form ref={form} action={run}>
    {children}
    <div className="acts">
      <ActionButton working={working} className={className}>{label}</ActionButton>
      <p role="status" tabIndex={-1} ref={message} aria-live={state.error ? 'off' : undefined} className={state.error ? 'say bad' : state.ok ? 'say ok' : 'say'}>
        {state.error && <><b>Problem: </b>{state.error}{state.signIn && <> <a href={here}>Sign in again</a></>}</>}
        {!state.error && state.ok}
      </p>
    </div>
  </form>
}
