'use client'
import { useActionState } from 'react'
import { ActionButton } from '../../_ui/ActionButton'
import { Field } from '../../_ui/parts'
import type { Body } from '../../../modules/offices/permissions'
import { saveSharedAction, type SharedState } from './actions'

export type Lists = { currencies: string[]; timezones: string[]; dateFormats: string[]; languages: string[] }
const example: Record<string, string> = { 'd MMMM yyyy': '7 March 2026', 'dd/MM/yyyy': '07/03/2026', 'MM/dd/yyyy': '03/07/2026', 'yyyy-MM-dd': '2026-03-07' }

// What the lodge and the chapter share, in a form of its own with its own version, so that saving the lodge's details never takes these with it. The checks are the server's:
// the answer lists what to put right, and what was typed stays. `both`: the installation has both bodies open, so the name for both and the way the colours meet are offered.
export function SharedForm({ initial, lists, body, both, readOnly }: { initial: SharedState; lists: Lists; body: Body; both: boolean; readOnly?: boolean }) {
  const [state, action] = useActionState<SharedState, FormData>(saveSharedAction, initial)
  const { values, errors = {} } = state
  const failed = !state.saved && !!state.message
  const key = JSON.stringify([values, errors, state.at])
  const text = (name: keyof typeof values, label: string, hint?: string, extra = {}) =>
    <Field id={`shared-${name}`} label={label} hint={hint} error={errors[name]}><input id={`shared-${name}`} name={name} defaultValue={values[name]} {...extra} /></Field>
  return <form className="form se-form" id="shared-form" key={key} action={action} noValidate>
    <fieldset className="plain-set" disabled={readOnly}>
      <input type="hidden" name="version" value={state.version} />
      <input type="hidden" name="body" value={body} />
      {failed && <p tabIndex={-1} role="alert" className="say bad">{state.message}</p>}
      <section className="sheet se-group" aria-labelledby="shared-h">
        <h2 id="shared-h">{both ? 'Both the lodge and the chapter' : 'Money, dates and time'}</h2>
        <p className="quiet">{both ? 'One choice for both, so that a page that is about neither never shows two. Changing it changes it for the lodge and for the chapter.' : 'How Akrogon counts money, writes dates and tells the time.'}</p>
        {text('currency', 'Currency', 'Three letters, for example GBP. Start typing and choose from the list.', { className: 'short', list: 'currencies', maxLength: 3, required: true, autoCapitalize: 'characters' })}
        <datalist id="currencies">{lists.currencies.map((c) => <option key={c} value={c} />)}</datalist>
        <Field id="shared-dateFormat" label="Date format" error={errors.dateFormat}><select id="shared-dateFormat" name="dateFormat" defaultValue={values.dateFormat}>{lists.dateFormats.map((f) => <option key={f} value={f}>{example[f] ?? f}</option>)}</select></Field>
        <Field id="shared-language" label="Language" error={errors.language}><select id="shared-language" name="language" defaultValue={values.language}>{lists.languages.map((l) => <option key={l} value={l}>{l === 'en-GB' ? 'English (British)' : l}</option>)}</select></Field>
        {text('timezone', 'Time zone', 'For example Europe/London. Start typing the name of a city to see the list.', { list: 'timezones', required: true, autoCapitalize: 'none', spellCheck: false })}
        <datalist id="timezones">{lists.timezones.map((z) => <option key={z} value={z} />)}</datalist>
        {both && text('sharedName', 'Name for both', 'Shown at the top of the menu for a person who belongs to both. Leave empty to use the lodge’s name.', { maxLength: 120 })}
        {both && <Field id="shared-joinStyle" label="How the blue and the red meet" hint="For a person who belongs to both: a soft edge, or a thin gold line." error={errors.joinStyle}>
          <select id="shared-joinStyle" name="joinStyle" defaultValue={values.joinStyle}><option value="soft">A soft edge</option><option value="line">A gold line</option></select>
        </Field>}
      </section>
      {state.current && <section className="sheet" aria-labelledby="shared-now"><h2 id="shared-now">What is saved now</h2><dl>
        {Object.entries(state.current).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl></section>}
    </fieldset>
    {readOnly ? <p className="quiet">You can see these settings. They are for the whole installation, so changing them needs the right to change settings in the lodge and in the chapter, as the Administrator has.</p> : <div className="acts"><ActionButton working="Saving…">Save these settings</ActionButton>
      <p tabIndex={-1} role="status" className={state.saved ? 'say ok' : 'say'}>{state.saved && state.message}</p>
    </div>}
  </form>
}
