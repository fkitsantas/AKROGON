'use client'
// The lodge's details form on Settings: every box, with its errors and the stale-version notice. The reducer is save() in actions.ts; it saves
// nothing itself. Read only (no save button) when `readOnly`, for a person without settings.edit.
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActionButton } from '../../_ui/ActionButton'
import { Field } from '../../_ui/parts'
import { SaveBar } from '../../_ui/SaveBar'
import type { Body } from '../../../modules/offices/permissions'
import { save, type State } from './actions'

type Name = keyof ReturnType<typeof labelsOf>
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const labelsOf = (body: Body) => ({
  lodgeName: `Name of the ${body}`, lodgeNumber: `${body === 'lodge' ? 'Lodge' : 'Chapter'} number`, jurisdiction: 'Jurisdiction',
  financialYearStartMonth: 'Financial year starts in', financialYearStartDay: 'Day of the month the year starts',
}) as const
const hintsOf = (body: Body): Partial<Record<Name, string>> => ({
  lodgeName: 'Shown in the menu, the titles of pages and the emails Akrogon sends.',
  jurisdiction: body === 'lodge' ? 'For example the name of the Grand Lodge the lodge belongs to.' : 'For example the name of the Supreme Grand Chapter the chapter belongs to.',
})
const requiredOf = (body: Body): Partial<Record<Name, string>> => ({ lodgeName: `the name of the ${body}`, lodgeNumber: `the ${body} number`, jurisdiction: body === 'lodge' ? 'the jurisdiction, for example the name of the Grand Lodge' : 'the jurisdiction, for example the name of the Supreme Grand Chapter' })

// What the person is told while typing. The server checks again with the same words: this only saves a round trip, and a script that fails changes nothing.
function problem(name: Name, form: HTMLFormElement, required: Partial<Record<Name, string>>): string {
  const value = (n: Name) => String((form.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim()
  const v = value(name)
  if (name in required) return v ? '' : `Enter ${required[name]}.`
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

/** The details form of one body. Permission: none here; save() and saveSettings() check `settings.edit`. `initial` is the saved version the form was opened with. */
export function SettingsForm({ initial, body, readOnly }: { initial: State; body: Body; readOnly?: boolean }) {
  const [state, action] = useActionState<State, FormData>(save, initial)
  const labels = labelsOf(body), hints = hintsOf(body), required = requiredOf(body)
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
    if (form) { const target = name === 'financialYearStartMonth' ? 'financialYearStartDay' : name; setFound({ at: state, map: { ...typed, [target]: problem(target, form, required) } }) }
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
      <input type="hidden" name="body" value={body} />
      {failed && <p ref={message} tabIndex={-1} className="say bad">{state.message}</p>}
      {failed && bad.length > 0 && <ul className="se-fix">{bad.map((n) => <li key={n}><a href={`#${n}`}>{labels[n]}</a></li>)}</ul>}
      {state.signedOut && <p><a href="/sign-in" target="_blank" rel="noopener">Sign in again (opens in a new tab)</a></p>}
      <Group id="lodge" title={body === 'lodge' ? 'The lodge' : 'The chapter'} why={`Who the ${body} is. Akrogon uses this in the menu, in page titles and in the emails it sends.`}>
        {text('lodgeName', { maxLength: 120 })}
        {text('lodgeNumber', { maxLength: 16, className: 'short' })}
        {text('jurisdiction', { maxLength: 120 })}
      </Group>
      <Group id="year" title="Financial year" why={`When the ${body}'s financial year starts.`}>
        <div className="two se-year">
          {choose('financialYearStartMonth', months.map((m, i) => [String(i + 1), m]), handlers('financialYearStartMonth'))}
          {text('financialYearStartDay', { inputMode: 'numeric', maxLength: 2, className: 'short' })}
        </div>
      </Group>
      {state.current && <section className="sheet" aria-labelledby="se-now"><h2 id="se-now">What is saved now</h2><dl>
        {(Object.keys(labels) as Name[]).map((name) => <div key={name}><dt>{labels[name]}</dt><dd>{state.current![name]}</dd></div>)}
      </dl></section>}
      </fieldset>
      {readOnly ? <p className="quiet">You can see these settings. Only a person who may change them can save a change.</p> : <div className="acts"><ActionButton working="Saving…">Save the settings</ActionButton>
        <p ref={done} tabIndex={-1} role="status" className={state.saved ? 'say ok' : 'say'}>{state.saved && state.message}{state.saved && <> <a href={body === 'lodge' ? '/audit' : '/audit?body=chapter'}>See it in the history</a></>}</p>
      </div>}
    </form>
    {!readOnly && <SaveBar key={key} form="settings-form" what={`the ${body}'s details`} />}
  </>
}
