import type { ReactNode } from 'react'

// A list of steps with the current one marked: the setup's, an update's, a maintenance's. `at` is the 1-based step shown (none: before step 1), `all`
// marks every step done. The words of every step are in the list for a screen reader whatever the width; the phone draws the same list as bars.
export function Stepper({ names, at, all, label }: { names: readonly ReactNode[]; at?: number; all?: boolean; label: string }) {
  return <ol className="steps" aria-label={label}>
    {names.map((name, i) => {
      const done = all || (at !== undefined && i + 1 < at)
      const here = !all && at === i + 1
      return <li key={i} className={done ? 'done' : undefined} aria-current={here ? 'step' : undefined}>
        {here && <span className="sr">Step {i + 1} of {names.length}: </span>}{name}{done && <span className="sr"> (done)</span>}
      </li>
    })}
  </ol>
}
