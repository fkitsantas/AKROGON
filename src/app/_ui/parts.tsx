import { Arrive } from './Arrive'
import { Children, cloneElement, Fragment, isValidElement, useId, type ReactNode } from 'react'

// The shared parts of every page (ui.css). Server components: no state, no logic, no inline styles. Each is one native element or a few,
// so it works without JavaScript. The offices, handover and notices pages use these and add no look of their own.

// The body a record belongs to, in words, for a person who sees both (CSS shows it only then). The colour of the page already follows `data-body` on the record's wrapper; the word
// and the shape of the mark mean colour is never the only signal. The Administrator office belongs to the whole installation: no tag, no colour of its own.
/** The value for `data-body` on a record's wrapper; the installation has none. */
export const bodyOf = (scope: 'installation' | 'lodge' | 'chapter') => (scope === 'installation' ? undefined : scope)
export const BodyTag = ({ scope }: { scope: 'installation' | 'lodge' | 'chapter' }) => scope === 'installation' ? null : <p className="tag">{scope === 'chapter' ? 'Chapter' : 'Lodge'}</p>
// The title card of a page, which also names the tab ("Offices - Quoinstone Lodge", by Arrive) and takes the focus after a move: the layout keeps the menu, so the page names itself. The way back (`back`), the one h1, and the short sentence that says what the page is for, in ONE card. `actions` sits at the h1's
// right, wrapping under it on a phone.
export function PageHeading({ title, lead, actions, back }: { title: string; lead?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return <div className="hi">
    <Arrive title={title} />
    {back && <p className="crumb">{back}</p>}
    <div className="top"><h1>{title}</h1>{actions}</div>
    {lead && <p className="lead">{lead}</p>}
  </div>
}

// A label, its hint and its error, each its own element and each tied to the control: the label by `for`, the hint and the error by
// aria-describedby (the error first), the error also by aria-invalid. So the control's name is the label alone, and the error is read
// when the box takes the focus. The first element in `children` is the control; it gets the id and the ties. `id` is given when the
// page needs to name the ids (they are `${id}-hint` and `${id}-error`), else one is made. Works in a server component.
export function Field({ id, label, hint, error, children }: { id?: string; label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  const made = useId()
  const uid = id ?? made
  // A fragment around the control and what goes with it (a box and its datalist) is opened: the first element inside is the control.
  const all = Children.toArray(children)
  const [control, ...rest] = all.length === 1 && isValidElement<{ children?: ReactNode }>(all[0]) && all[0].type === Fragment ? Children.toArray(all[0].props.children) : all
  const tied = isValidElement<Record<string, unknown>>(control)
    ? cloneElement(control, {
      id: uid,
      ...(error ? { 'aria-invalid': true } : {}),
      'aria-describedby': [error && `${uid}-error`, hint && `${uid}-hint`, control.props['aria-describedby']].filter(Boolean).join(' ') || undefined,
    })
    : control
  return <div className="field">
    <label htmlFor={uid}>{label}</label>
    {hint && <span className="hint" id={`${uid}-hint`}>{hint}</span>}
    {tied}{rest}
    {error && <span className="error" id={`${uid}-error`}><span className="sr">Problem: </span>{error}</span>}
  </div>
}

/** A link drawn as a button (`plain` for the quiet kind). */
export const LinkButton = ({ href, plain, children }: { href: string; plain?: boolean; children: ReactNode }) => <a className={plain ? 'btn plain' : 'btn'} href={href}>{children}</a>

// The colour family of a Notice; the label word, never the colour alone, carries the meaning.
export type Tone = 'info' | 'ok' | 'warn' | 'bad'
// A message with a bold first word. `bad` is for what went wrong and what to do; give it role="alert" only for a result the person is waiting for.
// `action`: a link or button that belongs to the notice, in the same card.
export function Notice({ tone = 'info', label, role, children, action }: { tone?: Tone; label: string; role?: 'status' | 'alert'; children: ReactNode; action?: ReactNode }) {
  return <div className={tone === 'info' ? 'notice' : `notice ${tone}`} role={role}><p><b>{label}</b> {children}</p>{action && <div className="acts">{action}</div>}</div>
}

// A white sheet with a heading, for a list of rows or a short text. `id` lets a section be named by its heading.
export function Sheet({ title, id, children }: { title?: string; id?: string; children: ReactNode }) {
  return <section className="sheet" aria-labelledby={title ? id : undefined}>{title && <h2 id={id}>{title}</h2>}{children}</section>
}
/** The list that holds Row items. */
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
export const SignedOut = ({ children }: { children?: ReactNode }) => <div className="notice"><p><b>Not signed in, or not allowed here.</b> <a href="/sign-in">Sign in first</a>, then come back to this page. Already signed in? Then this page is not for your office; ask whoever looks after this site.{children && <> {children}</>}</p></div>
