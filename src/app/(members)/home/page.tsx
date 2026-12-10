import { Arrive } from '../../_ui/Arrive'
import { currentPerson } from '../../../modules/auth/session'
import { noticesFor } from '../../../modules/notices/service'
import { myInvitations } from '../../../modules/transfers/invite'
import { allowed, allowedAnywhere } from '../../../modules/offices/guard'
import { officesHeld, shellView } from '../../../modules/offices/shell'
import { electWork } from '../../../modules/installation/mine'
import { tasksOf } from '../../../modules/tasks/mine'
import { LinkButton, Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../../_ui/parts'
import { joinNames } from '../../../modules/offices/menu'
import { lodgeZone } from '../../../modules/lodge/zone'
import { calendarDay, dayIn } from '../../../platform/zone'
import { adminChecks, overdue, type Check } from './checks'
import { ActionForm } from '../../_ui/ActionForm'
import { readAllAction } from '../notices/actions'
import { TaskTick } from './TaskTick'
import { handoverWork, linkable } from './work'

export const dynamic = 'force-dynamic'
const TITLE = 'Home'
const SHOWN = 5
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const unreadable = (name: string, detail: string) => <Row key={name} name={name} detail={detail} state="Could not be read" tone="warn" />

// An office such as Scribe E. already ends in its full stop
const sentence = (text: string) => (text.endsWith('.') ? text : `${text}.`)
// What needs doing for THIS person, joined over every office they hold, and what they may do next. Every figure comes from a service that checks the
// permission itself. A part that cannot be read (a table that a waiting database change has not made yet) says so; it is never left out as if all were well.
/**
 * The Home page (`/`): what needs doing for the signed-in person, their news and their offices. Permission: signed in; every figure is read through
 * a service that checks its own permission, and a part that cannot be read is shown as such (never left out). Read only.
 */
export default async function Home() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <><PageHeading title={TITLE} /><SignedOut /></>
  const zone = await lodgeZone()
  const held = await officesHeld(person.id).catch(() => null)
  const taskOffices = (held ?? []).filter((h) => h.permissions.includes('tasks.manage')).map((h) => ({ id: h.id, name: h.office }))
  const [mine, notices, checks, mayAudit, mayBackups, mayHost, work, invitations, parts] = await Promise.all([
    taskOffices.length ? tasksOf(taskOffices) : Promise.resolve({ offices: [], failed: false }),
    noticesFor(50).catch(() => null),
    adminChecks(zone).catch((): Check[] => []),
    allowedAnywhere('audit.view').catch(() => false),
    allowed('backups.manage').catch(() => false),
    allowed('updates.manage').catch(() => false),
    handoverWork(person).catch((): Awaited<ReturnType<typeof handoverWork>> => ({ decisions: [], checklists: [], reach: new Map(), failed: true })),
    myInvitations().catch(() => null),
    electWork(person.id).catch(() => []),
  ])
  const elects = parts.filter((p) => p.elect && p.state) // the Master Elect holds no office, so Home says what is theirs to do; it goes when the Installation is complete
  const open = mine.offices.flatMap((o) => o.open.map((t) => ({ ...t, office: o.name, officeId: o.id })))
    .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9') || a.createdAt.localeCompare(b.createdAt))
  const done = mine.offices.flatMap((o) => o.done.map((t) => ({ ...t, office: o.name, officeId: o.id }))).sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')).slice(0, SHOWN)
  const lateTasks = open.filter((t) => overdue(t.dueAt, zone)), otherTasks = open.filter((t) => !overdue(t.dueAt, zone))
  const wrong = checks.filter((c) => c.ok === false), blind = checks.filter((c) => c.ok === null)
  const worry = held === null || mine.failed || notices === null || blind.length > 0 || work.failed || invitations === null
  const needs = open.length + wrong.length + work.decisions.length + work.checklists.length + (invitations?.length ?? 0)
  const fine = checks.filter((c) => c.ok)
  // News: what happened, newest first. Of several notices about one handover only the newest counts, whether or not it was read; a notice about an approval
  // that waits in "Needs doing" is not said twice; one about a handover that is over, or that this person may not open, has no link.
  const latest = (() => { const seen = new Set<string>(); return (notices ?? []).filter((n) => { const key = n.recordId ?? n.id; if (seen.has(key)) return false; seen.add(key); return true }) })()
  const news = latest.filter((n) => !n.read && !(n.kind === 'approval.requested' && work.decisions.some((d) => d.id === n.recordId)))
  const isOpenHandover = (id: string | null) => linkable(work, id)
  const noLongerHeld = (n: (typeof news)[number]) => n.kind === 'transfer.completed.former' && (held ?? []).every((h) => h.id !== n.officeId)
  const newsText = (n: (typeof news)[number]) => noLongerHeld(n) ? `${n.text.replace(', and you no longer hold it.', '')} on ${dayIn(n.at, zone)}. You no longer hold it${held && held.length === 0 ? ' and have no office now' : ''}.` : n.text
  const lodge = (await shellView()).lodge // the heading is the name of this person's body, as the menu's
  const task = (t: (typeof open)[number], late: boolean) => <Row key={t.id} name={t.title} detail={`${t.office}${t.dueAt ? `, due ${calendarDay(t.dueAt)}` : ''}`} state={late ? 'Overdue' : undefined} tone="late"><TaskTick office={t.officeId} task={t.id} title={t.title} /></Row>
  return <>
    <div className="hi"><Arrive title={TITLE} /><h1>{lodge ? `Home, ${lodge}` : 'Home'}</h1><p>{held?.length ? `You hold ${sentence(joinNames(held.map((h) => h.office)))} ` : ''}{new Date().toLocaleDateString('en-GB', { dateStyle: 'full', timeZone: zone })}.</p></div>
    {elects.map((p) => <Notice key={p.body} tone="warn" label={`You are ${p.body === 'lodge' ? 'Master Elect' : 'First Principal Elect'}.`} action={<LinkButton href={`/installation/arrange?body=${p.body}`}>{p.state === 'confirmed' ? 'See the officers' : 'Arrange the officers'}</LinkButton>}>{p.state === 'confirmed' ? `The officers are confirmed${p.effectiveAt ? `. They take effect on ${dayIn(p.effectiveAt, zone)}` : ''}. Until then you can change anything.` : 'Speak to each officer, then record who holds each office next year. Nothing changes before the Installation.'}</Notice>)}
    {held?.length === 0 && elects.length === 0 && <Notice label="No office yet.">You are signed in, but you cannot see anything yet. The lodge must give you an office first. Ask the person who looks after Akrogon for the lodge.</Notice>}
    {held === null && <Notice tone="warn" label="Not available now.">Your offices cannot be shown at the moment. Try again later.</Notice>}
    <div className="cols">
      <div>
        {(held === null || held.length > 0 || checks.length > 0) && <Sheet title="Needs doing" id="needs">
          {needs > 0 || worry ? <Rows>
            {lateTasks.map((t) => task(t, true))}
            {work.decisions.map((d) => <Row key={`d-${d.id}`} name={`Approve the handover of ${d.office}`} detail="Your approval is needed."><LinkButton plain href={`/handovers/${d.id}`}>Open<span className="sr"> the handover of {d.office}</span></LinkButton></Row>)}
            {invitations?.map((i, n) => <Row key={`i-${n}`} name={`You are invited to hold ${i.office}`} detail={`${i.effectiveAt ? `From ${dayIn(i.effectiveAt, zone)}. ` : ''}Use the link in the email sent to you to answer.`} />)}
            {work.checklists.map((c) => <Row key={`c-${c.id}`} name={`Handover checklist for ${c.office}`} detail={count(c.open, 'required item is', 'required items are') + ' not finished.'}><LinkButton plain href={`/handovers/${c.id}#checklist`}>Open<span className="sr"> the checklist of {c.office}</span></LinkButton></Row>)}
            {wrong.map((c) => <Row key={c.key} name={c.name} detail={c.detail}><LinkButton plain href={c.href}>{c.button}</LinkButton></Row>)}
            {otherTasks.slice(0, SHOWN + 3).map((t) => task(t, false))}
            {held === null && unreadable('Your offices', 'Tasks and notices of your offices are not shown.')}
            {mine.failed && unreadable('Your tasks', 'They are not shown.')}
            {work.failed && unreadable('Your handovers', 'What waits for you in them is not shown.')}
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
          {done.length > 0 && <details className="how quiet"><summary>Done recently</summary>
            <Rows>{done.map((t) => <Row key={t.id} name={t.title} detail={`${t.office}${t.completedAt ? `, done ${dayIn(t.completedAt, zone)}` : ''}`}><TaskTick office={t.officeId} task={t.id} title={t.title} done /></Row>)}</Rows>
          </details>}
        </Sheet>}
        {notices === null && <Sheet title="News" id="news"><Rows>{unreadable('Your notices', 'They are not shown.')}</Rows></Sheet>}
        {news.length > 0 && <Sheet title="News" id="news">
          <Rows>{news.slice(0, SHOWN).map((n) => <Row key={n.id} name={newsText(n)} detail={dayIn(n.at, zone)}>{n.recordType === 'office_transfer' && n.recordId && !n.kind.endsWith('.self') && isOpenHandover(n.recordId) && <LinkButton plain href={`/handovers/${n.recordId}`}>Open<span className="sr"> the handover</span></LinkButton>}</Row>)}</Rows>
          {news.length > SHOWN && <p className="quiet">{`${news.length - SHOWN} more.`}</p>}
          <ActionForm action={readAllAction} label="Mark all as read" tone="plain" working="Marking…" />
        </Sheet>}
      </div>
      <aside>
        {held && held.length > 0 && <Sheet title="Your offices" id="your-offices">
          <Rows>{held.map((h, i) => {
            const tasks = mine.offices.find((o) => o.id === h.id)
            return <Row key={`${h.id}-${i}`} name={h.office} detail={tasks ? count(tasks.open.length, 'open task', 'open tasks') : h.capacity === 'deputy' ? 'You are the deputy.' : 'You hold this office.'}><LinkButton plain href={`/offices/${h.id}`}>Open<span className="sr">{` ${h.office}`}</span></LinkButton></Row>
          })}</Rows>
        </Sheet>}
        {mayHost && fine.length > 0 && wrong.length === 0 && blind.length === 0 && <Sheet title="Akrogon itself" id="akrogon">
          <Rows>{fine.map((c) => <Row key={c.key} name={<a href={c.href}>{c.name}</a>} detail={c.detail} state="OK" tone="ok" />)}</Rows>
        </Sheet>}
      </aside>
    </div>
  </>
}
