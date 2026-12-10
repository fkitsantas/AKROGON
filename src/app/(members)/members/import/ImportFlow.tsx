// Client form for the member import: read the file, choose the columns, check, import.
// It holds no authority: every step goes through importAction, and the services check members.create and the whole file again.
// It is a plain form, so it also works without script.

'use client'
import { useActionState } from 'react'
import { ActionButton } from '../../../_ui/ActionButton'
import { DataTable } from '../../../_ui/parts'
import { importAction, type ImportState } from '../actions'

/** The columns a file can map to: [form name, label, required]. Phone and address are offered only when the body keeps contact details. */
const FIELDS: [string, string, boolean][] = [['firstName', 'First name', true], ['lastName', 'Last name', true], ['knownAs', 'Known as', false], ['email', 'Email address', false], ['phone', 'Phone', false], ['address', 'Address', false], ['number', 'Membership number', false], ['startsOn', 'Member since', false]]

// Three steps on one page, each a form that posts and comes back (it works without JavaScript): choose the file, say which column is which, look at the check and import. Nothing is kept on the
// server between the steps: the text of the file rides in a hidden box. "Check" and "Import" send the same boxes; the import checks everything again.
/** The import form for one body; shows the step the last answer asks for. */
export function ImportFlow({ body }: { body: string }) {
  const [state, run] = useActionState(importAction, {} as ImportState)
  const { preview, csv } = state
  const message = state.error ? <p role="alert" className="say bad"><b>Problem:</b> {state.error}</p> : state.ok ? <p role="status" className="say ok">{state.ok} <a href={body === 'lodge' ? '/members' : `/members?body=${body}`}>See the members</a></p> : null
  if (state.step === 'done') return <section className="sheet">{message}</section>
  if (!preview || !csv) return <form action={run} className="sheet" encType="multipart/form-data">
    <input type="hidden" name="body" value={body} /><input type="hidden" name="step" value="read" />
    <div className="field"><label htmlFor="i-file">The file (a CSV file, up to 256 KB)</label><input id="i-file" name="file" type="file" accept=".csv,.txt,text/csv" required /></div>
    <p className="quiet">A CSV file is a spreadsheet saved as plain text. In Excel, choose File, then Save As, then CSV. In Google Sheets, choose File, then Download, then CSV. The file is read and forgotten: it is not stored. The first row must hold the headings.</p>
    <div className="acts"><ActionButton>Read the file</ActionButton></div>
    {message}
  </form>
  return <form action={run} className="sheet">
    <input type="hidden" name="body" value={body} /><input type="hidden" name="csv" value={csv} />
    <fieldset><legend>Which column is which</legend>
      {FIELDS.filter(([name]) => preview.contacts || (name !== 'phone' && name !== 'address')).map(([name, label, required]) => <div className="field" key={name}><label htmlFor={`i-${name}`}>{label}{required ? '' : ' (optional)'}</label>
        <select id={`i-${name}`} name={`map_${name}`} defaultValue={String(preview.mapping[name as keyof typeof preview.mapping] ?? '')} required={required}>
          <option value="">{required ? 'Choose a column' : 'Not in the file'}</option>{preview.headers.map((h, i) => <option key={i} value={i}>{h.trim() || `Column ${i + 1}`}</option>)}</select></div>)}
    </fieldset>
    <p>{preview.rows} {preview.rows === 1 ? 'row' : 'rows'} in the file.{state.step === 'check' && <> {preview.good} are ready{preview.errors.length + preview.moreErrors ? ` and ${preview.errors.length + preview.moreErrors} have a fault` : ''}.</>}</p>
    {preview.sample.length > 0 && <DataTable id="import-sample" caption="The first rows, as they are in the file" head={preview.headers.map((h, i) => h.trim() || `Column ${i + 1}`)}>{preview.sample.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</DataTable>}
    {state.step === 'check' && preview.errors.length > 0 && <div role="alert"><h3>Rows with a fault</h3><p><b>Nothing is imported until every row is right.</b></p><ul>{preview.errors.map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>{preview.moreErrors > 0 && <p className="quiet">And {preview.moreErrors} more faults.</p>}</div>}
    <div className="acts">
      <ActionButton name="step" value="preview" className="plain" working="Checking…">Check the file</ActionButton>
      {state.step === 'check' && preview.errors.length === 0 && preview.moreErrors === 0 && preview.good > 0 && <ActionButton name="step" value="import" working="Importing…">Import {preview.good} {preview.good === 1 ? 'member' : 'members'}</ActionButton>}
    </div>
    {message}
  </form>
}
