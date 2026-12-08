import type { ReactNode } from 'react'

export const STEPS = ['Check this website', 'The web address', 'The database', 'Make the tables', 'Email', 'The Administrator']

// The setup's look: the steps at the side (a row of bars on a phone), the glass panel for the screen. `at` is the step shown (none: the code
// screen, before step 1), `all` marks every step done. The words of a step are in the list for a screen reader as well, whatever the width.
export function Frame({ at, all, children }: { at?: number; all?: boolean; children: ReactNode }) {
  return <>
    <a className="skip" href="#main">Skip to the page</a>
    <div className="setup">
      <aside>
        <p className="mark">Akrogon</p>
        <p className="quiet">The Digital Cornerstone of the Lodge</p>
        <ol className="steps" aria-label="The steps of the setup">
          {STEPS.map((name, i) => {
            const done = all || (at !== undefined && i + 1 < at)
            const here = !all && at === i + 1
            return <li key={name} className={done ? 'done' : undefined} aria-current={here ? 'step' : undefined}>{name}{done && <span className="sr"> (done)</span>}</li>
          })}
        </ol>
      </aside>
      <main className="panel glass" id="main" tabIndex={-1}>{children}</main>
    </div>
  </>
}

// The long instructions for cPanel. Open when the step cannot be done without them; the person can fold them away.
export const How = ({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) =>
  <details className="how sheet" open={open}><summary>{title}</summary>{children}</details>
