import { config } from '../../platform/config'
import { Notice, Row, Rows, Sheet } from '../_ui/parts'

// What is left to do after the setup wizard. `lastCall` is the time of the last scheduled call (null: none yet, undefined: it could not be read).
export type Todo = { details: boolean; email: boolean; scheduled: boolean }
export const todoFrom = (saved: boolean, lastCall: string | null | undefined): Todo => ({ details: saved, email: !!config().smtp, scheduled: !!lastCall })
export const finished = (t: Todo) => t.details && t.email && t.scheduled

// One list for the settings page and for the end of the wizard. When nothing is left it says so, and says what comes next, instead of a list.
export function Remaining({ todo, base = '' }: { todo: Todo; base?: string }) {
  if (finished(todo)) return <Notice tone="ok" label="Setup is finished.">The lodge&rsquo;s details are saved, email works and the scheduled work arrives. Next: <a href="/home">Home</a>.</Notice>
  return <Sheet title="Finish setting up" id="remaining">
    <Rows>
      <Row name="The lodge’s details" detail={todo.details ? 'The lodge’s details are saved.' : <>Fill in <a href={`${base}#lodge`}>the form</a> and save it.</>} state={todo.details ? 'Done' : 'To do'} tone={todo.details ? 'ok' : 'warn'} />
      <Row name="Email" detail={todo.email ? 'Email is set up.' : 'Email is not set up, so sign-in codes cannot be emailed. Until it is, a person who looks after the hosting account can sign in with the recovery file.'} state={todo.email ? 'Done' : 'To do'} tone={todo.email ? 'ok' : 'warn'} />
      <Row name="Scheduled work" detail={todo.scheduled ? 'Scheduled work arrives.' : <>Follow <a href={`${base}#cron`}>the instructions</a> to add it.</>} state={todo.scheduled ? 'Done' : 'To do'} tone={todo.scheduled ? 'ok' : 'warn'} />
    </Rows>
  </Sheet>
}
