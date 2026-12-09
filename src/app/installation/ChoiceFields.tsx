'use client'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { Field } from '../_ui/parts'

// A group of radio buttons and, under it, the email box that only "Another person" needs. Without script both are always there and the server decides; with script the box
// appears when "Another person" is chosen and is required then. The radios are native, so the arrow keys and the labels work as they do everywhere.
export type Choice = { value: string; label: ReactNode; hint?: ReactNode; disabled?: boolean }
export function ChoiceFields({ id, legend, name, choices, initial, emailName, initialEmail, emailValue = 'other', emailLabel = 'Email address', emailHint }: {
  id: string; legend: string; name: string; choices: Choice[]; initial: string; emailName: string; initialEmail?: string; emailValue?: string; emailLabel?: string; emailHint?: ReactNode
}) {
  const [value, setValue] = useState(initial)
  const js = useSyncExternalStore(() => () => {}, () => true, () => false)
  const needs = value === emailValue
  return <>
    <fieldset onChange={(e) => { if (e.target instanceof HTMLInputElement && e.target.name === name) setValue(e.target.value) }}>
      <legend>{legend}</legend>
      <div className="pick">{choices.map((c) => <label key={c.value}>
        <input type="radio" name={name} value={c.value} defaultChecked={c.value === initial} disabled={c.disabled} />
        <span>{c.label}{c.hint && <small className="hint">{c.hint}</small>}</span>
      </label>)}</div>
    </fieldset>
    <div className="reveal" hidden={js && !needs}>
      <Field id={`${id}-email`} label={emailLabel} hint={emailHint ?? 'One plain address, such as name@example.org. They sign in with it.'}>
        <input name={emailName} type="email" maxLength={120} autoComplete="off" inputMode="email" defaultValue={initialEmail} required={js && needs} />
      </Field>
    </div>
  </>
}
