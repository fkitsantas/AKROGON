'use client'
import { useState } from 'react'
import { say } from '../_ui/say'
import { toast } from '../_ui/toast'
import type { Answer } from '../_ui/answer'
import { completeAction, readAction, reopenAction } from './actions'

// Without JavaScript this is a plain form that posts to the server action. With it, the press is answered where the person is looking: a message with
// Undo (a task) that stays until it is used or dismissed. The way back is also on the page ("Done recently" has Reopen), so the message is never the only one.
const data = (office: string, task: string) => { const f = new FormData(); f.set('office', office); f.set('task', task); return f }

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
    toast({ text: `Marked done: ${title}`, undo: { label: 'Undo', run: () => { void (async () => { const back = await reopenAction(data(office, task)); say(back.error ?? `Reopened: ${title}`, !!back.error) })() } } })
  }
  return <form action={act as unknown as (form: FormData) => void} onSubmit={(e) => { e.preventDefault(); void press(e.currentTarget) }}>
    <input type="hidden" name="office" value={office} /><input type="hidden" name="task" value={task} />
    <button className={done ? 'plain' : 'ho-tick'} aria-disabled={busy || undefined}>{done ? 'Reopen' : 'Mark done'}<span className="sr">: {title}</span></button>
  </form>
}

export function ReadAll() {
  const [busy, setBusy] = useState(false)
  return <form action={readAction as unknown as () => void} onSubmit={async (e) => { e.preventDefault(); if (busy) return; setBusy(true); const a = await readAction(); setBusy(false); if (a.error) say(a.error, true); else toast({ text: 'Every notice is marked as read.' }) }}>
    <button className="plain" aria-disabled={busy || undefined}>Mark all as read</button>
  </form>
}
