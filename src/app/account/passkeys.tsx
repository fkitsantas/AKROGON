'use client'
import { useRouter } from 'next/navigation'
import { useId, useState, useSyncExternalStore } from 'react'
import { makePasskey, passkeysWork } from '../_ui/passkey-browser'
import { Field } from '../_ui/parts'
import { say } from '../_ui/say'
import { beginAddPasskeyAction, finishAddPasskeyAction } from './actions'

// Adding a passkey needs the browser's own screen, so it needs script; the list, renaming and removing are plain forms. A refusal is said here in words and takes the focus.
export function AddPasskey() {
  const can = useSyncExternalStore(() => () => {}, passkeysWork, () => false)
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const line = useId()
  if (!can) return <p className="quiet">This browser cannot make passkeys. Open this page in a current browser, on a device with a screen lock, fingerprint or face.</p>
  async function add(form: HTMLFormElement) {
    const name = String(new FormData(form).get('name') ?? '')
    setBusy(true); setError(undefined)
    try {
      const begun = await beginAddPasskeyAction()
      if (!begun.options) { setError(begun.error); return }
      const response = await makePasskey(begun.options)
      if (!response) { setError('No passkey was made. You closed the window, or this device has none to offer. Try again.'); return }
      const done = await finishAddPasskeyAction(name, response)
      if (done.error) { setError(done.error); return }
      say(done.ok ?? 'The passkey is saved.')
      form.reset()
      router.refresh()
    } finally { setBusy(false) }
  }
  return <form onSubmit={(e) => { e.preventDefault(); if (!busy) void add(e.currentTarget) }}>
    <Field label="Name for the new passkey" hint="For example: Work laptop, or Phone. It helps you tell them apart."><input name="name" maxLength={60} required aria-describedby={line} /></Field>
    <div className="acts"><button aria-disabled={busy || undefined}>{busy ? 'Waiting for your device…' : 'Add a passkey'}</button></div>
    <p id={line} role="status" tabIndex={-1} className={error ? 'say bad' : 'say'} ref={(el) => { if (el && error) el.focus() }}>{error && <><b>Problem: </b>{error}</>}</p>
  </form>
}
