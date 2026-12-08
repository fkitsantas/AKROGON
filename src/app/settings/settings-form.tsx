'use client'
import { useActionState, useEffect, useRef } from 'react'
import { Field } from '../_ui/parts'
import { save, type State } from './actions'

export type Lists = { currencies: string[]; timezones: string[]; dateFormats: string[]; languages: string[] }
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const labels = {
  lodgeName: 'Name of the lodge', lodgeNumber: 'Lodge number', jurisdiction: 'Jurisdiction', currency: 'Currency (three-letter code)',
  financialYearStartMonth: 'Financial year starts in', financialYearStartDay: 'Day of the month it starts', timezone: 'Time zone',
  dateFormat: 'Date format', language: 'Language',
} as const
const example: Record<string, string> = { 'd MMMM yyyy': '7 March 2026', 'dd/MM/yyyy': '07/03/2026', 'MM/dd/yyyy': '03/07/2026', 'yyyy-MM-dd': '2026-03-07' }
const hints = { jurisdiction: 'For example the name of the Grand Lodge the lodge belongs to.' } as Record<string, string>

export function SettingsForm({ initial, lists }: { initial: State; lists: Lists }) {
  const [state, action, busy] = useActionState<State, FormData>(save, initial)
  const { values, errors = {} } = state
  const message = useRef<HTMLParagraphElement>(null)
  // The form is rebuilt after every action, so focus goes to the message beside the button: it is read out, it is in view, and the next Tab reaches the fields.
  useEffect(() => { if (state !== initial) message.current?.focus() }, [state, initial])
  // The form is reset after every action, so each field is given what was last typed: nothing is lost when an error comes back.
  const field = (name: keyof typeof labels, input: React.ReactNode) =>
    <Field key={name} label={labels[name]} hint={hints[name]} hintId={`${name}-hint`} error={errors[name]} errorId={`${name}-error`}>{input}</Field>
  const aria = (name: keyof typeof labels) => ({
    id: name, name, 'aria-invalid': errors[name] ? true : undefined,
    'aria-describedby': [errors[name] && `${name}-error`, hints[name] && `${name}-hint`].filter(Boolean).join(' ') || undefined,
  })
  const text = (name: keyof typeof labels, extra = {}) => field(name, <input {...aria(name)} defaultValue={values[name]} required {...extra} />)
  const choose = (name: keyof typeof labels, options: [string, string][]) => field(name, <select {...aria(name)} defaultValue={values[name]}>
    {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
  </select>)
  const failed = Object.keys(errors).length > 0 || !!state.current

  // The key makes the browser start the fields again from what the server sent back, so a reset after the action cannot empty them.
  return <form className="form" key={JSON.stringify([values, errors])} action={action} noValidate onSubmit={(e) => { if (busy) e.preventDefault() }}>
    <input type="hidden" name="version" value={state.version} />
    {text('lodgeName', { maxLength: 120 })}
    {text('lodgeNumber', { maxLength: 16 })}
    {text('jurisdiction', { maxLength: 120 })}
    {field('currency', <><input {...aria('currency')} defaultValue={values.currency} list="currencies" maxLength={3} required /><datalist id="currencies">{lists.currencies.map((c) => <option key={c} value={c} />)}</datalist></>)}
    {choose('financialYearStartMonth', months.map((m, i) => [String(i + 1), m]))}
    {text('financialYearStartDay', { inputMode: 'numeric', maxLength: 2 })}
    {field('timezone', <><input {...aria('timezone')} defaultValue={values.timezone} list="timezones" required /><datalist id="timezones">{lists.timezones.map((z) => <option key={z} value={z} />)}</datalist></>)}
    {choose('dateFormat', lists.dateFormats.map((f) => [f, example[f] ?? f]))}
    {choose('language', lists.languages.map((l) => [l, l === 'en-GB' ? 'English (British)' : l]))}
    <div className="acts">
      <button aria-disabled={busy || undefined}>{busy ? 'Saving…' : 'Save the settings'}</button>
      <p ref={message} tabIndex={-1} role={failed ? 'alert' : 'status'} className={failed ? 'say bad' : state.saved ? 'say ok' : 'say'}>{state.message}</p>
    </div>
    {state.current && <dl>
      {(Object.keys(labels) as (keyof typeof labels)[]).map((name) => <div key={name}><dt>{labels[name]}</dt><dd>{state.current![name]}</dd></div>)}
    </dl>}
  </form>
}
