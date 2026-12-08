'use client'
import { useActionState } from 'react'
import { useEffect, useRef } from 'react'
import { backupNow, restoreNow, type Result, type RestoreResult } from './actions'

export function BackupForm() {
  const [result, action, busy] = useActionState<Result, FormData>(backupNow, {})
  return <form action={action}>
    <button disabled={busy}>{busy ? 'Making the backup…' : 'Make a backup now'}</button>
    <p role="status">
      {result.error}
      {result.made && `The backup ${result.made} was made and checked.`}
    </p>
  </form>
}

// Two steps: the person types a short word. Works without JavaScript, because the server action goes straight to the form.
export function RestoreForm({ file }: { file: string }) {
  const [result, action, busy] = useActionState<RestoreResult, FormData>(restoreNow, {})
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.error || result.done) message.current?.focus() }, [result])
  return <form action={action}>
    <input type="hidden" name="file" value={file} />
    <label>Type RESTORE to confirm <input name="confirm" autoComplete="off" required /></label> <button disabled={busy}>{busy ? 'Restoring…' : 'Restore'}</button>
    <p role="status" tabIndex={-1} ref={message}>
      {result.error}
      {result.fresh && !result.done && ` A fresh backup of the site as it was before is kept as ${result.fresh}.`}
      {result.closed && <> The site is closed. <a href="/maintenance">Open the maintenance page</a>; you are signed in there.</>}
      {result.done && `The backup was put back. A fresh backup of the site as it was before is kept as ${result.fresh}. Download it from the list if you may need it: later backups replace it.`}
      {result.done && <> Every sign-in ended with the restore, yours too, because the backup replaced the sign-in records. <a href="/sign-in">Sign in again</a> to carry on.</>}
    </p>
  </form>
}
