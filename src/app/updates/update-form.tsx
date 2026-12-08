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
      if (live?.version === result.installing) location.assign(changesDatabase ? '/maintenance' : '/updates') // the site is closed until the database changes are applied
      else if (Date.now() - started > 120_000) { clearInterval(timer); setOutcome('slow') }
    }, 3000)
    return () => clearInterval(timer)
  }, [result.installing, changesDatabase])

  const wait = busy || !!result.installing
  return <form action={action} onSubmit={(e) => { if (wait) e.preventDefault() }}>
    <input type="hidden" name="version" value={version} />
    {changesDatabase && <p>This version changes the database. Akrogon first makes a checked backup, which can take a few minutes, and closes the site to visitors. You then open the maintenance page, with the code from the file <code>shared/maintenance-code.txt</code>, and apply the changes there.</p>}
    <div className="acts"><button aria-disabled={wait || undefined}>{busy ? (changesDatabase ? 'Making the backup…' : 'Downloading…') : 'Update now'}</button></div>
    <p role="status" className={result.error ? 'say bad' : 'say'}>
      {result.error}
      {result.installing && outcome === 'waiting' && `Starting version ${result.installing}. This page reloads when it is ready.`}
      {result.installing && outcome === 'slow' && 'The new version has not answered. Reload this page in a few minutes. If the new version cannot run, the previous one is put back.'}
    </p>
  </form>
}
