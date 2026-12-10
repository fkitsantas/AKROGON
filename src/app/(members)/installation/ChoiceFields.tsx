'use client'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { Field } from '../../_ui/parts'

// Form fields of the Installation screens: RadioGroup (native radios), HowFields (how the lodge elected) and ChoiceFields (radios plus the email box that only "Another person" needs).
// Without script both are always there and the server decides; with script the box
// appears when "Another person" is chosen and is required then. The radios are native, so the arrow keys and the labels work as they do everywhere.
/** One radio choice. */
export type Choice = { value: string; label: ReactNode; hint?: ReactNode; disabled?: boolean }

// Radios whose state is React's, so that what is shown is what is sent even after a refusal (the form is emptied when its action ends, and a controlled radio keeps its choice).
export function RadioGroup({ legend, name, choices, value, onChange, hint }: { legend: string; name: string; choices: Choice[]; value: string; onChange: (value: string) => void; hint?: ReactNode }) {
  return <fieldset>
    <legend>{legend}</legend>
    <div className="pick">{choices.map((c) => <label key={c.value}>
      <input type="radio" name={name} value={c.value} checked={value === c.value} disabled={c.disabled} onChange={() => onChange(c.value)} />
      <span>{c.label}{c.hint && <small className="hint">{c.hint}</small>}</span>
    </label>)}</div>
    {hint && <span className="hint">{hint}</span>}
  </fieldset>
}

// How the lodge elected: a choice of two, kept as the person made it.
/** How the election was made (ballot, or a sole nominee declared elected). */
export function HowFields({ initial }: { initial: string }) {
  const [how, setHow] = useState(initial)
  return <RadioGroup legend="How was the election made?" name="how" value={how} onChange={setHow} hint="Not needed when the present holder stays."
    choices={[{ value: 'ballot', label: 'By ballot' }, { value: 'sole_nominee', label: 'The election of a sole nominee was declared' }]} />
}

/** Radios with an email box that shows, and becomes required, when `emailValue` is chosen. */
export function ChoiceFields({ id, legend, name, choices, initial, emailName, initialEmail, emailValue = 'other', emailLabel = 'Email address', emailHint }: {
  id: string; legend: string; name: string; choices: Choice[]; initial: string; emailName: string; initialEmail?: string; emailValue?: string; emailLabel?: string; emailHint?: ReactNode
}) {
  const [value, setValue] = useState(initial)
  const js = useSyncExternalStore(() => () => {}, () => true, () => false)
  const needs = value === emailValue
  return <>
    <RadioGroup legend={legend} name={name} choices={choices} value={value} onChange={setValue} />
    <div className="reveal" hidden={js && !needs}>
      <Field id={`${id}-email`} label={emailLabel} hint={emailHint ?? 'One plain address, such as name@example.org. They sign in with it.'}>
        <input name={emailName} type="email" maxLength={120} autoComplete="off" inputMode="email" defaultValue={initialEmail} required={js && needs} />
      </Field>
    </div>
  </>
}
