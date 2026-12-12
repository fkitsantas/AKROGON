'use client'
import { useState, useSyncExternalStore } from 'react'
import { passkeysWork, signWithPasskey } from '../_ui/passkey-browser'
import { beginPasskeySignInAction, finishPasskeySignInAction } from './actions'

// "Sign in with a passkey": drawn only when the browser has passkeys (and script runs), so without them the page is the code form alone. The emailed code is always the fallback.
export function PasskeySignIn({ next }: { next?: string }) {
  const can = useSyncExternalStore(() => () => {}, passkeysWork, () => false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  if (!can) return null
  async function go() {
    setBusy(true); setError(undefined)
    try {
      const begun = await beginPasskeySignInAction()
      if (!begun.options) { setError(begun.error); return }
      const response = await signWithPasskey(begun.options)
      if (!response) { setError('No passkey was used. You can try again, or use the emailed code below.'); return }
      const done = await finishPasskeySignInAction(response)
      if (done.done) window.location.assign(next ?? '/sign-in'); else setError(done.error)
    } finally { setBusy(false) }
  }
  return <div className="passkey-sign-in">
    <h2>Or use a passkey</h2>
    <div className="acts"><button type="button" aria-disabled={busy || undefined} onClick={() => { if (!busy) void go() }}>{busy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}</button></div>
    <p role="status" tabIndex={-1} className={error ? 'say bad' : 'say'} ref={(el) => { if (el && error) el.focus() }}>{error && <><b>Problem: </b>{error}</>}</p>
    {error && <p className="quiet">No passkey yet, or not on this device? Use the emailed code above.</p>}
  </div>
}
