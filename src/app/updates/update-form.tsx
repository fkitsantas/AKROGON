'use client'
import { useActionState, useEffect, useState } from 'react'
import { updateNow, type Result } from './actions'

export function UpdateForm({ version, changesDatabase }: { version: string; changesDatabase: boolean }) {
  const [result, action, busy] = useActionState<Result, FormData>(updateNow, {})
  const [outcome, setOutcome] = useState<'waiting' | 'slow'>('waiting')

  // The restart happens on the next request, so asking is also what starts the new version.
  useEffect(() => {
    if (!result.installing) return
    const started = Date.now()
    const timer = setInterval(async () => {
      const live = await fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).catch(() => null)
      if (live?.version === result.installing) location.reload()
      else if (Date.now() - started > 120_000) { clearInterval(timer); setOutcome('slow') }
    }, 3000)
    return () => clearInterval(timer)
  }, [result.installing])

  return <form action={action}>
    <input type="hidden" name="version" value={version} />
    {changesDatabase && <p><label><input type="checkbox" name="backedUp" value="yes" required /> I have backed up the database in my hosting control panel. This version changes it, and going back may need that backup.</label></p>}
    <button disabled={busy || !!result.installing}>{busy ? 'Downloading…' : 'Update now'}</button>
    <p role="status">
      {result.error}
      {result.installing && outcome === 'waiting' && `Starting version ${result.installing}. This page reloads when it is ready.`}
      {result.installing && outcome === 'slow' && 'The new version has not answered. Reload this page in a few minutes. If the new version cannot run, the previous one is put back.'}
    </p>
  </form>
}
