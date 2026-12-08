import { ADD_USUAL_OFFICES, emailIsSetUp } from '../../platform/readiness'
import { LinkButton, Row, Rows, Sheet } from '../_ui/parts'
import { schedule } from './cron'

// What is left to do after the setup wizard. `lastCall` is the time of the last scheduled call (null: none yet, undefined: it could not be read).
export type Todo = { details: boolean; email: boolean; scheduled: boolean; offices: boolean }
export const todoFrom = (saved: boolean, lastCall: string | null | undefined, offices = true): Todo =>
  ({ details: saved, email: emailIsSetUp(), scheduled: schedule(lastCall) === 'running', offices })
export const finished = (t: Todo) => t.details && t.email && t.scheduled && t.offices
const count = (t: Todo) => [t.details, t.email, t.scheduled, t.offices].filter(Boolean).length

// The list for the last page of the wizard: what is done, and for each thing left a button that goes to it. The settings page does not use it, so
// settings never looks like an unfinished step.
export function Remaining({ todo }: { todo: Todo }) {
  const done = (ok: boolean) => ({ state: ok ? <><span aria-hidden="true">{'✓'} </span>Done</> : 'To do', tone: ok ? 'ok' as const : 'warn' as const })
  return <Sheet title="Finish setting up" id="remaining">
    <p className="se-progress" role="group" aria-label="Progress"><progress max={4} value={count(todo)} aria-label="Steps done" /> <span>{count(todo)} of 4 done</span></p>
    <Rows>
      <Row name="The lodge’s details" detail={todo.details ? 'Saved.' : 'The name, number and jurisdiction of the lodge, and its currency and time zone.'} {...done(todo.details)}>{!todo.details && <LinkButton plain href="/settings#lodge-h">Fill in</LinkButton>}</Row>
      <Row name="Email" detail={todo.email ? 'Akrogon can email sign-in codes.' : 'Sign-in codes cannot be emailed yet. Until it is, a person who looks after the hosting account can sign in with the recovery file.'} {...done(todo.email)} />
      <Row name="Scheduled work" detail={todo.scheduled ? 'Running.' : 'Akrogon needs your hosting account to call it every 15 minutes. The page shows how.'} {...done(todo.scheduled)}>{!todo.scheduled && <LinkButton plain href="/settings#cron">See how</LinkButton>}</Row>
      <Row name="The offices" detail={todo.offices ? 'The usual offices are there.' : `${ADD_USUAL_OFFICES} (Secretary, Treasurer and the rest), then give each one a holder.`} {...done(todo.offices)}>{!todo.offices && <LinkButton plain href="/offices">Add the usual offices</LinkButton>}</Row>
    </Rows>
  </Sheet>
}
