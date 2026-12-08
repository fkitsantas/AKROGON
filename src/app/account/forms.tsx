'use client'
import { useState } from 'react'
import { say } from '../_ui/say'
import { toast } from '../_ui/toast'
import { endOthersAction, endSessionAction, type Result } from './actions'

// Plain forms: the server action is the form's own action, so they work without JavaScript and the page is drawn again. With JavaScript the press is
// answered at once where the person is looking (a message that stays, and the live region), and the page refreshes itself from the server action.
// Signing a browser out is not undone, so the row goes only after the server has said yes: nothing is shown early.
// A form's action is typed to return nothing; the answer is read only by the script path, and a plain post ignores it.
const plain = (act: (form: FormData) => Promise<Result>) => act as unknown as (form: FormData) => void
function useAnswer() {
  const [busy, setBusy] = useState(false)
  const run = async (act: () => Promise<Result>) => {
    if (busy) return
    setBusy(true)
    const result = await act()
    setBusy(false)
    if (result.error) say(result.error, true)
    else { say(result.message ?? ''); toast({ text: result.message ?? '' }) }
  }
  return { busy, run }
}

export function EndOneForm({ id, label }: { id: string; label: string }) {
  const { busy, run } = useAnswer()
  return <form className="inline" action={plain(endSessionAction)} onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); void run(() => endSessionAction(data)) }}>
    <input type="hidden" name="id" value={id} /><button className="plain" aria-disabled={busy || undefined}>{busy ? 'Signing out…' : 'End this session'}<span className="sr">{`: ${label}`}</span></button>
  </form>
}
export function EndOthersForm() {
  const { busy, run } = useAnswer()
  return <form action={plain(endOthersAction)} onSubmit={(e) => { e.preventDefault(); void run(endOthersAction) }}>
    <div className="acts"><button className="danger" aria-disabled={busy || undefined}>{busy ? 'Signing out…' : 'End all the other sessions'}</button></div>
  </form>
}
