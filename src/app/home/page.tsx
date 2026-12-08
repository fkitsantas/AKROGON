import { currentPerson } from '../../modules/auth/session'
import { noticesFor } from '../../modules/notices/service'
import { allowed } from '../../modules/offices/guard'
import { officesHeld } from '../../modules/offices/shell'
import { tasksOf } from '../../modules/tasks/mine'
import { Members } from '../_ui/Members'
import { LinkButton, Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../_ui/parts'
import { lodgeZone } from '../../modules/lodge/zone'
import { calendarDay, dayIn } from '../../platform/zone'
import { adminChecks, overdue, type Check } from './checks'
import { ActionForm } from '../_ui/ActionForm'
import { readAllAction } from '../notices/actions'
import { TaskTick } from './TaskTick'

export const dynamic = 'force-dynamic'
const TITLE = 'Home'
const SHOWN = 5
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const unreadable = (name: string, detail: string) => <Row key={name} name={name} detail={detail} state="Could not be read" tone="warn" />

// What needs doing for THIS person, joined over every office they hold, and what they may do next. Every figure comes from a service that checks the
// permission itself. A part that cannot be read (a table that a waiting database change has not made yet) says so; it is never left out as if all were well.
export default async function Home() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/home"><PageHeading title={TITLE} /><SignedOut /></Members>
  const zone = await lodgeZone()
  const held = await officesHeld(person.id).catch(() => null)
  const taskOffices = (held ?? []).filter((h) => h.permissions.includes('tasks.manage')).map((h) => ({ id: h.id, name: h.office }))
  const [mine, notices, checks, mayAudit, mayBackups] = await Promise.all([
    taskOffices.length ? tasksOf(taskOffices) : Promise.resolve({ offices: [], failed: false }),
    noticesFor(50).then((all) => all.filter((n) => !n.read), () => null),
    adminChecks(zone).catch((): Check[] => []),
    allowed('audit.view').catch(() => false),
    allowed('backups.manage').catch(() => false),
  ])
  const open = mine.offices.flatMap((o) => o.open.map((t) => ({ ...t, office: o.name, officeId: o.id })))
    .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9') || a.createdAt.localeCompare(b.createdAt))
  const done = mine.offices.flatMap((o) => o.done.map((t) => ({ ...t, office: o.name, officeId: o.id }))).sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')).slice(0, SHOWN)
  const late = mine.offices.map((o) => ({ ...o, late: o.open.filter((t) => overdue(t.dueAt, zone)).length })).filter((o) => o.late > 0)
  const wrong = checks.filter((c) => c.ok === false), blind = checks.filter((c) => c.ok === null)
  const worry = held === null || mine.failed || notices === null || blind.length > 0
  const needs = late.length + wrong.length + (notices?.length ? 1 : 0)
  const fine = checks.filter((c) => c.ok)
  return <Members title={TITLE} current="/home">
    <PageHeading title={TITLE} />
    {held?.length === 0 && <Notice label="No office yet.">You are signed in, but you cannot see anything yet. The lodge must give you an office first. Ask the person who looks after Akrogon for the lodge.</Notice>}
    {held === null && <Notice tone="warn" label="Not available now.">Your offices cannot be shown at the moment. Try again later.</Notice>}
    {(held === null || held.length > 0 || checks.length > 0) && <Sheet title="Needs doing" id="needs">
      {needs > 0 || worry ? <Rows>
        {late.map((o) => <Row key={o.id} name={`${count(o.late, 'task is', 'tasks are')} overdue in ${o.name}`} detail="The date they were due has passed." state="Overdue" tone="late"><LinkButton plain href={`/offices/${o.id}`}>Open tasks</LinkButton></Row>)}
        {notices && notices.length > 0 && <Row name={`${count(notices.length, 'notice', 'notices')} not read`} state="To do" tone="warn"><LinkButton plain href="#notices">Read them</LinkButton></Row>}
        {wrong.map((c) => <Row key={c.key} name={c.name} detail={c.detail} state="Needs attention" tone="warn"><LinkButton plain href={c.href}>{c.button}</LinkButton></Row>)}
        {held === null && unreadable('Your offices', 'Tasks and notices of your offices are not shown.')}
        {mine.failed && unreadable('Your tasks', 'They are not shown.')}
        {notices === null && unreadable('Your notices', 'They are not shown.')}
        {blind.map((c) => unreadable(c.name, c.detail))}
      </Rows> : <>
        <p><b className="state ok">&#10003; Nothing needs doing.</b></p>
        <ul className="links">
          {open.length > 0 && <li><a href="#tasks">Look at your open tasks</a></li>}
          {taskOffices.length > 0 && open.length === 0 && <li><a href={`/offices/${taskOffices[0]?.id}`}>Add a task for {taskOffices[0]?.name}</a></li>}
          {mayBackups && <li><a href="/backups">Make a backup</a></li>}
          {mayAudit && <li><a href="/audit">See what has changed lately</a></li>}
          <li><a href="/account/sessions">See where you are signed in</a></li>
        </ul>
      </>}
    </Sheet>}
    {taskOffices.length > 0 && !mine.failed && <Sheet title="Your tasks" id="tasks">
      {open.length === 0 ? <p className="quiet">No open tasks. Well done.</p> : <>
        <Rows>{open.slice(0, SHOWN).map((t) => <Row key={t.id} name={t.title} detail={`${t.office}${t.dueAt ? `, due ${calendarDay(t.dueAt)}` : ''}`} state={overdue(t.dueAt, zone) ? 'Overdue' : undefined} tone="late"><TaskTick office={t.officeId} task={t.id} title={t.title} /></Row>)}</Rows>
        {open.length > SHOWN && <p className="quiet">{`${open.length - SHOWN} more, in the offices below.`}</p>}
      </>}
      <ul className="links">{mine.offices.map((o) => <li key={o.id}><a href={`/offices/${o.id}`}>{`All tasks: ${o.name}`}</a></li>)}</ul>
      {done.length > 0 && <details className="how quiet"><summary>Done recently</summary>
        <Rows>{done.map((t) => <Row key={t.id} name={t.title} detail={`${t.office}${t.completedAt ? `, done ${dayIn(t.completedAt, zone)}` : ''}`}><TaskTick office={t.officeId} task={t.id} title={t.title} done /></Row>)}</Rows>
      </details>}
    </Sheet>}
    {notices && notices.length > 0 && <Sheet title="Notices" id="notices">
      <Rows>{notices.slice(0, SHOWN).map((n) => <Row key={n.id} name={n.text} detail={dayIn(n.at, zone)}>{n.recordType === 'office_transfer' && n.recordId && !n.kind.endsWith('.self') && <LinkButton plain href={`/handovers/${n.recordId}`}>Open the handover</LinkButton>}</Row>)}</Rows>
      {notices.length > SHOWN && <p className="quiet">{`${notices.length - SHOWN} more.`}</p>}
      <ActionForm action={readAllAction} label="Mark all as read" tone="plain" working="Marking…" />
    </Sheet>}
    {held && held.length > 0 && <section aria-label="Your offices" className="ho-offices">
      {held.map((h, i) => {
        const tasks = mine.offices.find((o) => o.id === h.id)
        return <section key={`${h.id}-${i}`} className="sheet" aria-labelledby={`office-${i}`}>
          <h2 id={`office-${i}`}>{h.office}</h2>
          <p className="quiet">{tasks ? count(tasks.open.length, 'open task', 'open tasks') : h.capacity === 'deputy' ? 'You are the deputy.' : 'You hold this office.'}</p>
          <LinkButton plain href={`/offices/${h.id}`}>{`Open ${h.office}`}</LinkButton>
        </section>
      })}
    </section>}
    {fine.length > 0 && wrong.length === 0 && blind.length === 0 && <details className="how sheet"><summary>Akrogon itself: all well</summary>
      <Rows>{fine.map((c) => <Row key={c.key} name={<a href={c.href}>{c.name}</a>} detail={c.detail} state="OK" tone="ok" />)}</Rows>
    </details>}
  </Members>
}
