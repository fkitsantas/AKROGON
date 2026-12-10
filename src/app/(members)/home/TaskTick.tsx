'use client'
import { useState } from 'react'
import { keepFocus } from '../../_ui/focus'
import { say } from '../../_ui/say'
import { toast } from '../../_ui/toast'
import type { Answer } from '../../_ui/answer'
import { completeAction, reopenAction } from './actions'

// Without JavaScript this is a plain form that posts to the server action. With it, the press is answered where the person is looking: a message with
// Undo (a task) that stays until it is used or dismissed. The way back is also on the page ("Done recently" has Reopen), so the message is never the only one.
const data = (office: string, task: string) => { const f = new FormData(); f.set('office', office); f.set('task', task); return f }

/** The tick of one task (`done`: its Reopen button instead). `office` and `task` are ids sent to the action, which checks the permission. */
export function TaskTick({ office, task, title, done }: { office: string; task: string; title: string; done?: boolean }) {
  const [busy, setBusy] = useState(false)
  const act = done ? reopenAction : completeAction
  async function press(form: HTMLFormElement) {
    if (busy) return
    setBusy(true)
    const answer: Answer = await act(new FormData(form))
    setBusy(false)
    if (answer.error) return say(answer.error, true)
    if (done) return toast({ text: `Reopened: ${title}` })
    const after = form.closest('li')?.nextElementSibling?.querySelector<HTMLInputElement>('input[name=task]')?.value // the tick of the next task gets the focus
    keepFocus(() => (after ? document.querySelector<HTMLInputElement>(`input[name=task][value="${after}"]`)?.form?.querySelector('button') : null))
    form.closest('li')?.classList.add('leave') // it leaves the list smoothly; the page is drawn again by the action
    toast({ text: `Marked done: ${title}`, undo: { label: 'Undo', run: () => { void (async () => { const back = await reopenAction(data(office, task)); say(back.error ?? `Reopened: ${title}`, !!back.error) })() } } })
  }
  return <form className={done ? undefined : 'tickform'} action={act as unknown as (form: FormData) => void} onSubmit={(e) => { e.preventDefault(); void press(e.currentTarget) }}>
    <input type="hidden" name="office" value={office} /><input type="hidden" name="task" value={task} />
    <button className={done ? 'plain' : 'donebtn'} aria-disabled={busy || undefined}>{done ? 'Reopen' : <><span className="mk" aria-hidden="true">&#10003;</span><span className="donelabel" aria-hidden="true">Done</span></>}<span className="sr">{done ? '' : 'Mark done'}: {title}</span></button>
  </form>
}
