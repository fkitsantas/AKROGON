'use client'
// The lodge's details form on Settings: every box, with its errors and the stale-version notice. The reducer is save() in actions.ts; it saves
// nothing itself. Read only (no save button) when `readOnly`, for a person without settings.edit.
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActionButton } from '../../_ui/ActionButton'
import { Field } from '../../_ui/parts'
import { SaveBar } from '../../_ui/SaveBar'
import { save, type State } from './actions'

export type Lists = { currencies: string[]; timezones: string[]; dateFormats: string[]; languages: string[] }
type Name = keyof typeof labels
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const labels = {
  lodgeName: 'Name of the lodge', lodgeNumber: 'Lodge number', jurisdiction: 'Jurisdiction', currency: 'Currency',
  financialYearStartMonth: 'Financial year starts in', financialYearStartDay: 'Day of the month the year starts', timezone: 'Time zone',
  dateFormat: 'Date format', language: 'Language',
} as const
const example: Record<string, string> = { 'd MMMM yyyy': '7 March 2026', 'dd/MM/yyyy': '07/03/2026', 'MM/dd/yyyy': '03/07/2026', 'yyyy-MM-dd': '2026-03-07' }
const hints: Partial<Record<Name, string>> = {
  lodgeName: 'Shown in the menu, the titles of pages and the emails Akrogon sends.',
  jurisdiction: 'For example the name of the Grand Lodge the lodge belongs to.',
  currency: 'Three letters, for example GBP. Start typing and choose from the list.',
  timezone: 'For example Europe/London. Start typing the name of a city to see the list.',
}
const required: Partial<Record<Name, string>> = { lodgeName: 'the name of the lodge', lodgeNumber: 'the lodge number', jurisdiction: 'the jurisdiction, for example the name of the Grand Lodge' }

// What the person is told while typing. The server checks again with the same words: this only saves a round trip, and a script that fails changes nothing.
function problem(name: Name, form: HTMLFormElement, lists: Lists, saved: Record<string, string>): string {
  const value = (n: Name) => String((form.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim()
  const v = value(name)
  if (name in required) return v ? '' : `Enter ${required[name]}.`
  if (name === 'currency') return v.toUpperCase() === saved.currency || lists.currencies.includes(v.toUpperCase()) ? '' : 'Enter a three-letter currency code, for example GBP.'
  if (name === 'timezone') return v === saved.timezone || lists.timezones.includes(v) ? '' : 'Choose a time zone from the list, for example Europe/London.'
  if (name === 'financialYearStartDay' || name === 'financialYearStartMonth') {
    const month = Number(value('financialYearStartMonth')), day = Number(value('financialYearStartDay'))
    return /^\d{1,2}$/.test(value('financialYearStartDay')) && day >= 1 && day <= (monthDays[month - 1] ?? 31) ? '' : 'Enter a day that exists in that month.'
  }
  return ''
}

function Group({ id, title, why, children }: { id: string; title: string; why: string; children: ReactNode }) {
  return <section className="sheet se-group" aria-labelledby={`${id}-h`}>
    <h2 id={`${id}-h`}>{title}</h2>
    <p className="quiet">{why}</p>
    {children}
  </section>
}

/** The lodge's details form. Permission: none here; save() and saveSettings() check `settings.edit`. `initial` is the saved version the form was opened with. */
export function SettingsForm({ initial, lists, readOnly }: { initial: State; lists: Lists; readOnly?: boolean }) {
  const [state, action] = useActionState<State, FormData>(save, initial)
  const { values, errors = {} } = state
  // What the browser found while the person typed; it wins over the server's answer, until the next answer comes.
  const [found, setFound] = useState<{ at: State; map: Partial<Record<Name, string>> }>({ at: state, map: {} })
  const typed = found.at === state ? found.map : {}
  const message = useRef<HTMLParagraphElement>(null) // the answer to a failure, at the top, where the boxes to fix are listed
  const done = useRef<HTMLParagraphElement>(null) // the answer to a success, beside the button that was pressed
  const failed = !state.saved && !!state.message
  // The form is rebuilt after every action: a failure takes the focus (the message names the boxes), a success only says so.
  useEffect(() => { if (state !== initial) (failed ? message : done).current?.focus() }, [state, initial, failed])
  const shown = (name: Name) => (name in typed ? typed[name] : errors[name]) || undefined
  const check = (name: Name) => (e: { currentTarget: { form: HTMLFormElement | null } }) => {
    const form = e.currentTarget.form
    if (form) { const target = name === 'financialYearStartMonth' ? 'financialYearStartDay' : name; setFound({ at: state, map: { ...typed, [target]: problem(target, form, lists, initial.values) } }) }
  }
  // Once a box shows a fault it is checked at every key, so the fault goes as soon as it is put right. Before that it waits for the person to leave the box.
  const live = (name: Name) => (e: { currentTarget: { form: HTMLFormElement | null } }) => { if (shown(name === 'financialYearStartMonth' ? 'financialYearStartDay' : name)) check(name)(e) }
  const handlers = (name: Name) => ({ onBlur: check(name), onInput: live(name), onChange: live(name) })
  const field = (name: Name, input: ReactNode) => <Field key={name} id={name} label={labels[name]} hint={hints[name]} error={shown(name)}>{input}</Field>
  const text = (name: Name, extra = {}) => field(name, <input name={name} defaultValue={values[name]} required {...handlers(name)} {...extra} />)
  const choose = (name: Name, options: [string, string][], extra = {}) => field(name, <select name={name} defaultValue={values[name]} {...extra}>
    {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
  </select>)
  const bad = (Object.keys(labels) as Name[]).filter((n) => errors[n])
  const key = JSON.stringify([values, errors, state.at])

  // The key makes the browser start the fields again from what the server sent back, so a reset after the action cannot empty them.
  return <>
    <form className="form se-form" id="settings-form" key={key} action={action} noValidate>
      <fieldset className="plain-set" disabled={readOnly}>
      <input type="hidden" name="version" value={state.version} />
      {failed && <p ref={message} tabIndex={-1} role="alert" className="say bad">{state.message}</p>}
      {failed && bad.length > 0 && <ul className="se-fix">{bad.map((n) => <li key={n}><a href={`#${n}`}>{labels[n]}</a></li>)}</ul>}
      {state.signedOut && <p><a href="/sign-in" target="_blank" rel="noopener">Sign in again (opens in a new tab)</a></p>}
      <Group id="lodge" title="The lodge" why="Who the lodge is. Akrogon uses this in the menu, in page titles and in the emails it sends.">
        {text('lodgeName', { maxLength: 120 })}
        {text('lodgeNumber', { maxLength: 16, className: 'short' })}
        {text('jurisdiction', { maxLength: 120 })}
      </Group>
      <Group id="money" title="Money and dates" why="How the lodge counts its money and writes its dates.">
        {field('currency', <><input className="short" name="currency" defaultValue={values.currency} list="currencies" maxLength={3} required autoCapitalize="characters" {...handlers('currency')} /><datalist id="currencies">{lists.currencies.map((c) => <option key={c} value={c} />)}</datalist></>)}
        <div className="two se-year">
          {choose('financialYearStartMonth', months.map((m, i) => [String(i + 1), m]), handlers('financialYearStartMonth'))}
          {text('financialYearStartDay', { inputMode: 'numeric', maxLength: 2, className: 'short' })}
        </div>
        {choose('dateFormat', lists.dateFormats.map((f) => [f, example[f] ?? f]))}
      </Group>
      <Group id="time" title="Language and time" why="The language of the pages, and the time zone that decides what time Akrogon shows.">
        {choose('language', lists.languages.map((l) => [l, l === 'en-GB' ? 'English (British)' : l]))}
        {field('timezone', <><input name="timezone" defaultValue={values.timezone} list="timezones" required autoCapitalize="none" spellCheck={false} {...handlers('timezone')} /><datalist id="timezones">{lists.timezones.map((z) => <option key={z} value={z} />)}</datalist></>)}
      </Group>
      {state.current && <section className="sheet" aria-labelledby="se-now"><h2 id="se-now">What is saved now</h2><dl>
        {(Object.keys(labels) as Name[]).map((name) => <div key={name}><dt>{labels[name]}</dt><dd>{state.current![name]}</dd></div>)}
      </dl></section>}
      </fieldset>
      {readOnly ? <p className="quiet">You can see these settings. Only a person who may change them can save a change.</p> : <div className="acts"><ActionButton working="Saving…">Save the settings</ActionButton>
        <p ref={done} tabIndex={-1} role="status" className={state.saved ? 'say ok' : 'say'}>{state.saved && state.message}{state.saved && <> <a href="/audit">See it in the history</a></>}</p>
      </div>}
    </form>
    {!readOnly && <SaveBar key={key} form="settings-form" what="the settings" />}
  </>
}
