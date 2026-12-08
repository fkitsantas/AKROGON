import { currentPerson } from '../../modules/auth/session'
import { noticesFor } from '../../modules/notices/service'
import { allowed } from '../../modules/offices/guard'
import { officesHeld } from '../../modules/offices/shell'
import { tasksOf } from '../../modules/tasks/mine'
import { Members } from '../_ui/Members'
import { LinkButton, Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../_ui/parts'
import { lodgeName } from '../../modules/lodge/identity'
import { joinNames } from '../../modules/offices/menu'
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
  const lateTasks = open.filter((t) => overdue(t.dueAt, zone)), otherTasks = open.filter((t) => !overdue(t.dueAt, zone))
  const wrong = checks.filter((c) => c.ok === false), blind = checks.filter((c) => c.ok === null)
  const worry = held === null || mine.failed || notices === null || blind.length > 0
  const needs = open.length + wrong.length + (notices?.length ?? 0)
  const fine = checks.filter((c) => c.ok)
  const lodge = await lodgeName()
  const task = (t: (typeof open)[number], late: boolean) => <Row key={t.id} name={t.title} detail={`${t.office}${t.dueAt ? `, due ${calendarDay(t.dueAt)}` : ''}`} state={late ? 'Overdue' : undefined} tone="late"><TaskTick office={t.officeId} task={t.id} title={t.title} /></Row>
  return <Members title={TITLE} current="/home">
    <div className="hi"><h1>{lodge ? `Home, ${lodge}` : 'Home'}</h1><p>{held?.length ? `You hold ${joinNames(held.map((h) => h.office))}. ` : ''}{new Date().toLocaleDateString('en-GB', { dateStyle: 'full', timeZone: zone })}.</p></div>
    {held?.length === 0 && <Notice label="No office yet.">You are signed in, but you cannot see anything yet. The lodge must give you an office first. Ask the person who looks after Akrogon for the lodge.</Notice>}
    {held === null && <Notice tone="warn" label="Not available now.">Your offices cannot be shown at the moment. Try again later.</Notice>}
    <div className="cols">
      <div>
        {(held === null || held.length > 0 || checks.length > 0) && <Sheet title="Needs doing" id="needs">
          {needs > 0 || worry ? <Rows>
            {lateTasks.map((t) => task(t, true))}
            {notices?.slice(0, SHOWN).map((n) => <Row key={n.id} name={n.text} detail={dayIn(n.at, zone)}>{n.recordType === 'office_transfer' && n.recordId && !n.kind.endsWith('.self') && <LinkButton plain href={`/handovers/${n.recordId}`}>Open<span className="sr"> the handover</span></LinkButton>}</Row>)}
            {wrong.map((c) => <Row key={c.key} name={c.name} detail={c.detail}><LinkButton plain href={c.href}>{c.button}</LinkButton></Row>)}
            {otherTasks.slice(0, SHOWN + 3).map((t) => task(t, false))}
            {held === null && unreadable('Your offices', 'Tasks and notices of your offices are not shown.')}
            {mine.failed && unreadable('Your tasks', 'They are not shown.')}
            {notices === null && unreadable('Your notices', 'They are not shown.')}
            {blind.map((c) => unreadable(c.name, c.detail))}
          </Rows> : <>
            <p><b className="state ok">&#10003; Nothing needs doing.</b></p>
            <ul className="links">
              {taskOffices.length > 0 && <li><a href={`/offices/${taskOffices[0]?.id}`}>Add a task for {taskOffices[0]?.name}</a></li>}
              {mayBackups && <li><a href="/backups">Make a backup</a></li>}
              {mayAudit && <li><a href="/audit">See what has changed lately</a></li>}
              <li><a href="/account/sessions">See where you are signed in</a></li>
            </ul>
          </>}
          {notices && notices.length > SHOWN && <p className="quiet">{`${notices.length - SHOWN} more notices.`}</p>}
          {notices && notices.length > 0 && <ActionForm action={readAllAction} label="Mark all notices as read" tone="plain" working="Marking…" />}
          {done.length > 0 && <details className="how quiet"><summary>Done recently</summary>
            <Rows>{done.map((t) => <Row key={t.id} name={t.title} detail={`${t.office}${t.completedAt ? `, done ${dayIn(t.completedAt, zone)}` : ''}`}><TaskTick office={t.officeId} task={t.id} title={t.title} done /></Row>)}</Rows>
          </details>}
        </Sheet>}
      </div>
      <aside>
        {held && held.length > 0 && <Sheet title="Your offices" id="your-offices">
          <Rows>{held.map((h, i) => {
            const tasks = mine.offices.find((o) => o.id === h.id)
            return <Row key={`${h.id}-${i}`} name={h.office} detail={tasks ? count(tasks.open.length, 'open task', 'open tasks') : h.capacity === 'deputy' ? 'You are the deputy.' : 'You hold this office.'}><LinkButton plain href={`/offices/${h.id}`}>Open<span className="sr">{` ${h.office}`}</span></LinkButton></Row>
          })}</Rows>
        </Sheet>}
        {fine.length > 0 && wrong.length === 0 && blind.length === 0 && <Sheet title="Akrogon itself" id="akrogon">
          <Rows>{fine.map((c) => <Row key={c.key} name={<a href={c.href}>{c.name}</a>} detail={c.detail} state="OK" tone="ok" />)}</Rows>
        </Sheet>}
      </aside>
    </div>
  </Members>
}
