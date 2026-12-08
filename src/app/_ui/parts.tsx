import type { ReactNode } from 'react'

// The shared parts of every page (ui.css). Server components: no state, no logic, no inline styles. Each is one native element or a few,
// so it works without JavaScript. The offices, handover and notices pages use these and add no look of their own.

// The one h1 of a page, with the short sentence that says what the page is for. `actions` sits at its right, wrapping under it on a phone.
export function PageHeading({ title, lead, actions }: { title: string; lead?: ReactNode; actions?: ReactNode }) {
  return <>
    <div className="top"><h1>{title}</h1>{actions}</div>
    {lead && <p className="lead">{lead}</p>}
  </>
}

// A label with its hint and its error, tied to the control by the label itself. Pass the ids if the control names them in aria-describedby.
export function Field({ label, hint, error, hintId, errorId, children }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; hintId?: string; errorId?: string; children: ReactNode }) {
  return <label>
    {label}
    {hint && <span className="hint" id={hintId}>{hint}</span>}
    {children}
    {error && <span className="error" id={errorId}>{error}</span>}
  </label>
}

export const LinkButton = ({ href, plain, children }: { href: string; plain?: boolean; children: ReactNode }) => <a className={plain ? 'btn plain' : 'btn'} href={href}>{children}</a>

// A message with a bold first word. `bad` is for what went wrong and what to do; give it role="alert" only for a result the person is waiting for.
export type Tone = 'info' | 'ok' | 'warn' | 'bad'
export function Notice({ tone = 'info', label, role, children }: { tone?: Tone; label: string; role?: 'status' | 'alert'; children: ReactNode }) {
  return <div className={tone === 'info' ? 'notice' : `notice ${tone}`} role={role}><p><b>{label}</b> {children}</p></div>
}

// A white sheet with a heading, for a list of rows or a short text. `id` lets a section be named by its heading.
export function Sheet({ title, id, children }: { title?: string; id?: string; children: ReactNode }) {
  return <section className="sheet" aria-labelledby={title ? id : undefined}>{title && <h2 id={id}>{title}</h2>}{children}</section>
}
export const Rows = ({ children }: { children: ReactNode }) => <ul className="rows">{children}</ul>
// One row: the name and a quiet line under it on the left, a state word or a button on the right.
export function Row({ name, detail, state, tone, children }: { name: ReactNode; detail?: ReactNode; state?: ReactNode; tone?: 'ok' | 'warn' | 'late'; children?: ReactNode }) {
  return <li><span><b>{name}</b>{detail && <span className="quiet">{detail}</span>}</span>{state && <span className={tone ? `state ${tone}` : 'state'}>{state}</span>}{children}</li>
}

// A real table that scrolls sideways on a phone; the wrapper can be focused so that the arrow keys scroll it.
export function DataTable({ id, caption, head, children }: { id: string; caption: string; head: string[]; children: ReactNode }) {
  return <>
    <div className="table-scroll" role="region" aria-labelledby={id} tabIndex={0}>
      <table>
        <caption id={id}>{caption}</caption>
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
    <p className="hint scroll-hint">On a narrow screen, slide the table sideways to see every column.</p>
  </>
}

// A list with nothing in it: say what is empty and what to do.
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>

// A dangerous action behind a button that opens a box (a details element: no script, no trap). First say what is lost, then the control.
export function Confirm({ summary, children }: { summary: string; children: ReactNode }) {
  return <details className="confirm"><summary>{summary}</summary>{children}</details>
}

// What every page shows to somebody who is not signed in. Its words are tested: do not change them without the tests.
export const SignedOut = ({ children }: { children?: ReactNode }) => <div className="notice"><p><b>Not signed in.</b> <a href="/sign-in">Sign in first</a>, then come back to this page.{children && <> {children}</>}</p></div>
