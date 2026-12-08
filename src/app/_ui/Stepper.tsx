import type { ReactNode } from 'react'

// A list of steps with the current one marked: the setup's, an update's, a maintenance's. `at` is the 1-based step shown (none: before step 1), `all`
// marks every step done. The words of every step are in the list for a screen reader whatever the width. On a phone the list is drawn as bars, so a
// visible line "Step n of m: name" says where the person is, and in forced colours done and current differ by more than colour (ui.css).
export function Stepper({ names, at, all, label }: { names: readonly ReactNode[]; at?: number; all?: boolean; label: string }) {
  const here = !all && at !== undefined ? at : 0
  return <>
    {here > 0 && <p className="stepnow" aria-hidden="true">Step {here} of {names.length}: {names[here - 1]}</p>}
    <ol className="steps" aria-label={label}>
      {names.map((name, i) => {
        const done = all || (at !== undefined && i + 1 < at)
        const current = here === i + 1
        return <li key={i} className={done ? 'done' : undefined} aria-current={current ? 'step' : undefined}>
          {current && <span className="sr">Step {i + 1} of {names.length}: </span>}{name}{done && <span className="sr"> (done)</span>}
        </li>
      })}
    </ol>
  </>
}
