'use client'
import { createContext, useActionState, useContext, useEffect, useRef, type ReactNode } from 'react'
import { ActionButton } from '../../_ui/ActionButton'
import { say } from '../../_ui/say'
import type { Answer } from '../../_ui/answer'
import { endAction } from './actions'

// One answer for the whole page, drawn at the top of the list. The row that was ended is gone after the action, so an answer kept in the row would be gone
// with it; here it stays, with or without JavaScript (a plain post draws the page again with the answer in this place). The forms are plain forms.
type Ctx = { state: Answer; run: (form: FormData) => void }
const Answers = createContext<Ctx | null>(null)
const use = () => { const c = useContext(Answers); if (!c) throw new Error('Forms need SessionAnswers'); return c }

/** Holds the one answer of the page and the action behind every end-session form inside it. */
export function SessionAnswers({ children }: { children: ReactNode }) {
  const [state, run] = useActionState<Answer, FormData>(endAction, {})
  const line = useRef<HTMLParagraphElement>(null)
  const last = useRef(state)
  useEffect(() => {
    if (last.current === state) return
    last.current = state
    if (state.error) line.current?.focus(); else if (state.ok) say(state.ok)
  }, [state])
  return <Answers.Provider value={{ state, run }}>
    <p ref={line} role="status" tabIndex={-1} aria-live={state.error ? 'off' : undefined} className={state.error ? 'say bad' : state.ok ? 'say ok' : 'say'}>
      {state.error ? <><b>Problem: </b>{state.error}</> : state.ok}
    </p>
    {children}
  </Answers.Provider>
}

/** A plain form that ends one session; `label` names it for a screen reader. */
export function EndOneForm({ id, label }: { id: string; label: string }) {
  const { run } = use()
  return <form className="inline" action={run}>
    <input type="hidden" name="what" value="one" /><input type="hidden" name="id" value={id} />
    <ActionButton className="plain" working="Signing out…" asleep={false}>Sign out of this browser<span className="sr">{`: ${label}`}</span></ActionButton>
  </form>
}
/** A plain form that ends every session but this one. */
export function EndOthersForm() {
  const { run } = use()
  return <form action={run}>
    <input type="hidden" name="what" value="others" />
    <div className="acts"><ActionButton className="danger" working="Signing out…" asleep={false}>Sign out of the other browsers</ActionButton></div>
  </form>
}
