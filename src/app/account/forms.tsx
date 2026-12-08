'use client'
import { useActionState } from 'react'
import { endOthersAction, endSessionAction, type Result } from './actions'

// Plain forms: they work without JavaScript, because the server action is the form's own action, and the page is drawn again with the answer.
const Status = ({ result, busy }: { result: Result; busy: boolean }) => <p role="status">{busy ? 'Working…' : (result.error ?? result.message)}</p>

export function EndOneForm({ id }: { id: string }) {
  const [result, run, busy] = useActionState<Result, FormData>(endSessionAction, {})
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}><input type="hidden" name="id" value={id} /><button aria-disabled={busy || undefined}>End this session</button><Status result={result} busy={busy} /></form>
}
export function EndOthersForm() {
  const [result, run, busy] = useActionState<Result, FormData>(endOthersAction, {})
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}><button aria-disabled={busy || undefined}>End all the other sessions</button><Status result={result} busy={busy} /></form>
}
