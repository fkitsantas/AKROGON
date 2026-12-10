import { emailIsSetUp } from '../../../platform/readiness'
import { LinkButton, Row, Rows, Sheet } from '../../_ui/parts'
import { schedule } from './cron'

// What is left to do after the setup wizard. `lastCall` is the time of the last scheduled call (null: none yet, undefined: it could not be read). `what`: what the details are of, from the open bodies: "lodge", "chapter" or "lodge and chapter".
export type Todo = { details: boolean; what: string; email: boolean; scheduled: boolean }
/** The three steps after setup, each read now: details saved, email set up, scheduled call seen. Read only. */
export const todoFrom = (saved: boolean, lastCall: string | null | undefined, what = 'lodge'): Todo =>
  ({ details: saved, what, email: emailIsSetUp(), scheduled: schedule(lastCall) === 'running' })
/** True when all three steps are done. */
export const finished = (t: Todo) => t.details && t.email && t.scheduled
const count = (t: Todo) => [t.details, t.email, t.scheduled].filter(Boolean).length

// The list for the last page of the wizard: what is done, and for each thing left a button that goes to it. The settings page does not use it, so
// settings never looks like an unfinished step.
export function Remaining({ todo }: { todo: Todo }) {
  const done = (ok: boolean) => ({ state: ok ? <><span aria-hidden="true">{'✓'} </span>Done</> : 'To do', tone: ok ? 'ok' as const : 'warn' as const })
  return <Sheet title="Finish setting up" id="remaining">
    <p className="se-progress" role="group" aria-label="Progress"><progress max={3} value={count(todo)} aria-label="Steps done" /> <span>{count(todo)} of 3 done</span></p>
    <Rows>
      <Row name={`Details of the ${todo.what}`} detail={todo.details ? 'Saved.' : `The name, number and jurisdiction of the ${todo.what}, and the financial year.`} {...done(todo.details)}>{!todo.details && <LinkButton plain href="/settings#lodge-h">Fill in</LinkButton>}</Row>
      <Row name="Email" detail={todo.email ? 'Akrogon can email sign-in codes.' : 'Sign-in codes cannot be emailed yet. Until it is, a person who looks after the hosting account can sign in with the recovery file.'} {...done(todo.email)} />
      <Row name="Scheduled work" detail={todo.scheduled ? 'Running.' : 'Akrogon needs your hosting account to call it every 15 minutes. The page shows how.'} {...done(todo.scheduled)}>{!todo.scheduled && <LinkButton plain href="/settings#cron">See how</LinkButton>}</Row>
    </Rows>
  </Sheet>
}
