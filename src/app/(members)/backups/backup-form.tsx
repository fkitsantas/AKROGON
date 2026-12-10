'use client'
// The two forms of the Backups page: make a backup, and restore one. Both work without JavaScript; the server decides every time.
import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ActionButton } from '../../_ui/ActionButton'
import { Field } from '../../_ui/parts'
import { backupNow, restoreNow, type Result, type RestoreResult } from './actions'

/** The 'Make a backup now' button and its answer. Posts to backupNow(). */
export function BackupForm() {
  const [result, action, busy] = useActionState<Result, FormData>(backupNow, {})
  return <form action={action}>
    <div className="acts">
      <ActionButton working="Making the backup…">Make a backup now</ActionButton>
      <p role="status" className={result.error ? 'say bad' : result.made ? 'say ok' : 'say'}>
        {result.error && <><b>Problem: </b>{result.error}</>}
        {result.made && 'Backup made and checked. It is at the top of the list.'}
        {busy && 'It takes up to a few minutes. Do not close this page.'}
      </p>
    </div>
  </form>
}

// The word is typed in a window that names what is lost. The button waits (aria-disabled, so it keeps its place) until the word matches, and the server
// compares again; without JavaScript it is a plain form and the server alone decides.
/** The restore window for one backup: lists what is lost and needs the word RESTORE before the button works. Posts to restoreNow(). */
export function RestoreForm({ file, made }: { file: string; made: string }) {
  const [result, action, busy] = useActionState<RestoreResult, FormData>(restoreNow, {})
  const [typed, setTyped] = useState('')
  const script = useSyncExternalStore(() => () => {}, () => true, () => false) // false while drawn on the server; before the script runs the button is not marked dimmed: the server alone decides
  const message = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result.error || result.done) message.current?.focus() }, [result])
  const ready = !script || typed.trim().toUpperCase() === 'RESTORE'
  return <form action={action} onSubmit={(e) => { if (busy || !ready) e.preventDefault() }}>
    <input type="hidden" name="file" value={file} />
    <ul className="ca-lost">
      <li><strong>Everything recorded after {made} is lost.</strong></li>
      <li>Akrogon first keeps a copy of the site as it is now.</li>
      <li>The site is closed to visitors while it works, and everyone is signed out, you too.</li>
    </ul>
    <Field label="Type RESTORE to confirm" hint="Capital or small letters both work."><input name="confirm" autoComplete="off" required data-first value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
    <div className="acts"><button className="danger" aria-disabled={busy || !ready || undefined} onClick={(e) => { if (busy || !ready) e.preventDefault() }}>{busy ? 'Restoring…' : 'Restore this backup'}</button></div>
    <p role="status" tabIndex={-1} ref={message} className={result.error ? 'say bad' : result.done ? 'say ok' : 'say'}>
      {result.error && <><b>Problem: </b>{result.error}</>}
      {result.fresh && !result.done && ` A fresh backup of the site as it was before is kept as ${result.fresh}.`}
      {result.closed && <> The site is closed. <a href="/maintenance">Open the maintenance page</a>; you are signed in there.</>}
      {result.done && `The backup was put back. A fresh backup of the site as it was before is kept as ${result.fresh}. Download it from the list if you may need it: later backups replace it.`}
      {result.done && <> Every sign-in ended with the restore, yours too, because the backup replaced the sign-in records. <a href="/sign-in">Sign in again</a> to carry on.</>}
    </p>
  </form>
}
