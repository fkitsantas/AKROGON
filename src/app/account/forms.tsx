'use client'
import { useActionState, useEffect } from 'react'
import { endOthersAction, endSessionAction, type Result } from './actions'

// Plain forms: they work without JavaScript, because the server action is the form's own action, and the page is drawn again with the answer.
// With JavaScript an action that sets no cookie returns only its answer, so a finished one reloads the page to show the list as it is now.
const useDone = (result: Result) => useEffect(() => { if (result.done) window.location.reload() }, [result])
const Status = ({ result, busy }: { result: Result; busy: boolean }) => <p role="status" className={result.error && !busy ? 'say bad' : 'say'}>{busy ? 'Working…' : (result.error ?? result.message)}</p>

export function EndOneForm({ id }: { id: string }) {
  const [result, run, busy] = useActionState<Result, FormData>(endSessionAction, {})
  useDone(result)
  return <form className="inline" action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}><input type="hidden" name="id" value={id} /><button className="plain" aria-disabled={busy || undefined}>End this session</button><Status result={result} busy={busy} /></form>
}
export function EndOthersForm() {
  const [result, run, busy] = useActionState<Result, FormData>(endOthersAction, {})
  useDone(result)
  return <form action={run} onSubmit={(e) => { if (busy) e.preventDefault() }}><div className="acts"><button aria-disabled={busy || undefined}>End all the other sessions</button></div><Status result={result} busy={busy} /></form>
}
