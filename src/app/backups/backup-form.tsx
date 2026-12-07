'use client'
import { useActionState } from 'react'
import { backupNow, type Result } from './actions'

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
