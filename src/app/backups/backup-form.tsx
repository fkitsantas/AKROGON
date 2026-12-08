'use client'
import { useActionState } from 'react'
import { useEffect, useRef } from 'react'
import { Field } from '../_ui/parts'
import { backupNow, restoreNow, type Result, type RestoreResult } from './actions'

export function BackupForm() {
  const [result, action, busy] = useActionState<Result, FormData>(backupNow, {})
  return <form action={action} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <div className="acts">
      <button aria-disabled={busy || undefined}>{busy ? 'Making the backup…' : 'Make a backup now'}</button>
      <p role="status" className={result.error ? 'say bad' : result.made ? 'say ok' : 'say'}>
        {result.error}
        {result.made && `The backup ${result.made} was made and checked.`}
      </p>
    </div>
    <p className="hint">It takes up to a few minutes. Do not close this page.</p>
  </form>
}

// Two steps: the person types a short word. Works without JavaScript, because the server action goes straight to the form.
export function RestoreForm({ file, made }: { file: string; made: string }) {
  const [result, action, busy] = useActionState<RestoreResult, FormData>(restoreNow, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.error || result.done) message.current?.focus() }, [result])
  return <form action={action} onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <input type="hidden" name="file" value={file} />
    <h3>Restore the backup made on {made}?</h3>
    <p><strong>Everything recorded after that is lost.</strong> Akrogon first keeps a copy of the site as it is now, and closes the site to visitors while it works.</p>
    <Field label="Type RESTORE to confirm" hint="Capital or small letters both work."><input name="confirm" autoComplete="off" required /></Field>
    <div className="acts"><button className="danger" aria-disabled={busy || undefined}>{busy ? 'Restoring…' : 'Restore this backup'}</button></div>
    <p role="status" tabIndex={-1} ref={message} className={result.error ? 'say bad' : result.done ? 'say ok' : 'say'}>
      {result.error}
      {result.fresh && !result.done && ` A fresh backup of the site as it was before is kept as ${result.fresh}.`}
      {result.closed && <> The site is closed. <a href="/maintenance">Open the maintenance page</a>; you are signed in there.</>}
      {result.done && `The backup was put back. A fresh backup of the site as it was before is kept as ${result.fresh}. Download it from the list if you may need it: later backups replace it.`}
      {result.done && <> Every sign-in ended with the restore, yours too, because the backup replaced the sign-in records. <a href="/sign-in">Sign in again</a> to carry on.</>}
    </p>
  </form>
}
