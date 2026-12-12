'use client'
import { usePathname } from 'next/navigation'
import { useActionState, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import type { Answer } from './answer'
import { ActionButton } from './ActionButton'
import { keepFocus, watchFocus } from './focus'
import { say } from './say'
import { toast } from './toast'
import { sendUnread } from './unread'

type Act = (previous: Answer, form: FormData) => Promise<Answer>

// One form for every action that answers (_ui/answer.ts). It works without JavaScript: the browser posts the form, and the page comes back with the answer in it.
// - The button is an ActionButton (aria-disabled, never disabled), so the keyboard focus stays where it is while it works.
// - The message always exists, so it is read when its text arrives; an error takes the focus.
// - `signIn` in the answer adds a link back to this page, which then offers the sign-in again.
// - `closes`: the form is in a dialog; on success the dialog closes (the focus goes back to its opener), and a short confirmation says what was done.
// - `then`: ids, the first that exists gets the focus after success, for a form whose own button goes away or moves with the refresh.
// - `toastText` and `undo`: say it in a toast instead of beside the button, with Undo (another action and its fields) where the act can be taken back.
// - `base`: where `id` in an answer is, for the "Open it" link (the offices by default); `suffix` is added after the id (a query).
// - `silent`: the answer is not drawn beside the button (the toast says it); the text stays in the page, hidden, as the plain form's answer.
export function ActionForm({ action, label, working, tone, asleep, id, closes, then, silent, toastText, undo, base = '/offices', suffix = '', children }: {
  action: Act; base?: string; suffix?: string; label: string; working?: string; tone?: 'plain' | 'danger' | 'of-tick'; asleep?: boolean; id?: string; closes?: boolean; then?: string[]; silent?: boolean
  toastText?: string; undo?: { label?: string; action: Act; fields: Record<string, string> }; children?: ReactNode
}) {
  const [state, run] = useActionState(action, {} as Answer)
  const here = usePathname()
  const message = useRef<HTMLParagraphElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const typed = useRef<FormData>(null)
  const answered = useRef(state) // each answer is acted on once, even when the page draws the form again with new props
  useEffect(() => {
    if (answered.current === state) return
    answered.current = state
    if (message.current) message.current.hidden = false
    if (state.error) {
      // React empties the boxes when the action ends; what was typed comes back, so that a refusal costs nothing.
      const saved = typed.current
      if (saved) for (const el of form.current?.elements ?? []) if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.name && !['hidden', 'checkbox', 'radio', 'file'].includes(el.type)) { const v = saved.get(el.name); if (typeof v === 'string' && !el.value) el.value = v }
      message.current?.focus()
      return
    }
    if (typeof state.unread === 'number') sendUnread(state.unread)
    if (!state.ok) return
    if (closes) { form.current?.closest('dialog')?.close(); if (message.current) message.current.hidden = true } // not shown again when the window is opened later
    if (closes || toastText) {
      toast({
        text: toastText ?? state.ok,
        undo: undo && { label: undo.label ?? 'Undo', run: () => {
          const data = new FormData()
          for (const [name, value] of Object.entries(undo.fields)) data.set(name, value)
          void undo.action({}, data).then((back) => { if (back.error) say(back.error, true) })
        } },
      })
    }
    if (then) setTimeout(() => { for (const target of then) { const el = document.getElementById(target); if (el) { el.focus(); break } } }, 350)
    keepFocus(...(then ?? [])) // whatever else happens, the focus is never left on the body
  }, [state, closes, then, toastText, undo])
  const quiet = silent || !!toastText
  const live = useSyncExternalStore(() => () => {}, () => true, () => false) // with script: a Cancel of the same weight beside the main button (without: the one under the form)
  return <form ref={form} id={id} action={run} onSubmit={(e) => { if (message.current) message.current.hidden = false; typed.current = new FormData(e.currentTarget); watchFocus(8000, then) }}>
    {children}
    <div className="acts">
      <ActionButton className={tone} working={working} asleep={asleep}>{label}</ActionButton>
      {closes && live && <button type="button" className="plain cancel-in" onClick={() => form.current?.closest('dialog')?.close()}>Cancel</button>}
      <p ref={message} role="status" tabIndex={-1} aria-live={state.error ? 'off' : undefined} className={state.error ? 'say bad' : state.ok && !quiet ? 'say ok' : 'say'}>
      {state.error ? <><b>Problem:</b> {state.error}{state.signIn && <> <a href={here}>Sign in again</a></>}</> : state.ok && !quiet ? <>{state.ok}{state.id && <> <a href={`${base}/${state.id}${suffix}`}>Open it</a></>}</> : null}
      </p>
    </div>
    {quiet && state.ok && <span className="sr">{state.ok}</span>}
  </form>
}

// "Cancel" for a dialog: a form with method="dialog" closes it with no script. Put it after the action form, never inside it.
export function CancelForm({ label = 'Cancel', first }: { label?: string; first?: boolean }) {
  return <form method="dialog" className="of-cancel"><button className="plain" {...(first ? { 'data-first': true } : {})}>{label}</button></form>
}
