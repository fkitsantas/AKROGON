// One office with tabs for people, tasks, permissions and history.
// Who may see it: a holder of this office or someone with offices.view, decided by workspace(); each tab appears only for what the service returned. Editing is shown with offices.manage and checked again by each action.

import { BodyTag, Confirm, Field, Notice, PageHeading, SignedOut, bodyOf } from '../../../_ui/parts'
import { MoreMenu } from '../../../_ui/MoreMenu'
import { Dialog } from '../../../_ui/Dialog'
import { lodgeZone } from '../../../../modules/lodge/zone'
import { sharingOf } from '../../../../modules/mailbox/grants'
import { clientGrantsOf } from '../../../../modules/mailbox/client-grants'
import { listMailboxes } from '../../../../modules/mailbox/service'
import { personMay } from '../../../../modules/offices/guard'
import { officeAdmin, workspace } from '../../../../modules/workspace/service'
import { archiveOfficeAction, saveOfficeAction } from '../actions'
import { ActionForm, CancelForm } from '../forms'
import { plural } from '../words'
import { History } from './history'
import { People } from './people'
import { Mailboxes } from './mailboxes'
import { Permissions } from './permissions'
import { signInOld } from '../../handovers/SignInAgain'
import { Sharing } from './sharing'
import { Tasks } from './tasks'

export const dynamic = 'force-dynamic'

const refusal = (error: { code?: string; message?: string }) => error.code === 'NOT_FOUND' ? 'notfound' : error.message === 'FORBIDDEN' ? 'forbidden' : null
type Params = { history?: string; tab?: string; dialog?: string }

/**
 * One office (`/offices/[id]`): its seats, people, tasks, permissions and history, as tabs. Permission: workspace() decides who sees it (a holder
 * of this office, or `offices.view` or `audit.view`). Edit and archive are shown only with `offices.manage`; their actions check it again.
 */
export default async function OfficePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const { id } = await params
  const zone = await lodgeZone()
  const { history: cursor, tab: asked, dialog } = await searchParams
  // The service decides who may see the page: a holder of this office, or someone who may see the offices. Nothing is drawn for anyone it refuses.
  let view: Awaited<ReturnType<typeof workspace>> | null = null, problem: string | null = null
  try { view = await workspace(id, cursor) } catch (error) {
    const code = (error as { code?: string }).code
    problem = code === 'BAD_INPUT' ? 'cursor' : refusal(error as Error)
    if (!problem) throw error
  }
  if (problem === 'cursor') view = await workspace(id)
  if (!view) return <><PageHeading title="Office" />{problem === 'notfound'
    ? <Notice tone="warn" label="Not found.">There is no such office. <a href="/offices">Back to the offices</a>.</Notice>
    : <SignedOut />}</>

  const admin = view.can.viewOffices ? await officeAdmin(id, view.can.addresses) : null
  const { office, can } = view
  const manage = !!admin && can.manageOffices && !office.archived
  const fixed = !!admin?.office.fixed
  // Only a person who may connect mailboxes in this office's body sees the tab; the service checks again on every call.
  const mailboxes = (office.scope === 'lodge' || office.scope === 'chapter') && await personMay('mailbox.connect', office.scope).catch(() => false) ? await listMailboxes(office.id).catch(() => null) : null
  const clients: Record<string, Awaited<ReturnType<typeof clientGrantsOf>>> = {}
  for (const m of mailboxes ?? []) { const c = await clientGrantsOf(m.id).catch(() => null); if (c) clients[m.id] = c }
  const sharing = (office.scope === 'lodge' || office.scope === 'chapter') && !office.archived ? await sharingOf(office.id).catch(() => null) : null // null: the person manages no mailbox of this office
  const openTasks = view.tasks?.filter((t) => !t.done).length ?? 0
  const tabs = [
    { id: 'people', label: 'People' },
    ...(view.tasks ? [{ id: 'tasks', label: `Tasks${openTasks ? ` ${openTasks}` : ''}` }] : []),
    ...(admin ? [{ id: 'permissions', label: 'Permissions' }] : []),
    ...(mailboxes ? [{ id: 'mailboxes', label: 'Mailboxes' }] : []),
    ...(sharing ? [{ id: 'sharing', label: 'Sharing' }] : []),
    ...(view.history ? [{ id: 'history', label: 'History' }] : []),
  ]
  const tab = tabs.find((t) => t.id === (asked ?? (cursor ? 'history' : '')))?.id ?? (view.tasks ? 'tasks' : 'people') // a place in the history is only ever asked for by the history
  const here = (opened: string) => `/offices/${office.id}?tab=${tab}&dialog=${opened}`
  const held = view.holders.length > 0

  const edit = manage && admin && <Dialog id="edit" title={`Edit ${office.name}`} opener="Edit office" bare open={dialog === 'edit'} href={here('edit')}>
    <ActionForm action={saveOfficeAction} label="Save the office" closes>
      <input type="hidden" name="id" value={office.id} />
      <Field label="Name" hint={fixed ? 'The Administrator office keeps its name.' : undefined}><input name="name" defaultValue={office.name} required maxLength={120} readOnly={fixed} data-first /></Field>
      <Field label="What it is for"><textarea name="description" rows={3} maxLength={2000} defaultValue={office.description ?? ''} /></Field>
      <Field label="Responsibilities"><textarea name="responsibilities" rows={5} maxLength={4000} defaultValue={office.responsibilities ?? ''} /></Field>
      <Field label="Seats" hint="How many people hold it at once"><input name="seats" type="number" min={1} max={20} defaultValue={office.seats} required className="short" /></Field>
    </ActionForm>
    <CancelForm />
    {!fixed && <section className="of-danger" aria-labelledby="of-archive">
      <h3 id="of-archive">Archive this office</h3>
      <p>It is kept with its history but can no longer be changed or held. Nobody may hold it, so end any assignment first.</p>
      <Confirm summary="Archive this office…">
        <ActionForm action={archiveOfficeAction} label="Archive this office" tone="danger">
          <input type="hidden" name="id" value={office.id} />
          <label className="check"><input type="checkbox" required /> I understand it cannot be held or changed afterwards</label>
        </ActionForm>
      </Confirm>
    </section>}
  </Dialog>

  const handoverLink = view.can.handovers && !view.openHandover && !office.archived && <a href={`/handovers/new?office=${office.id}`}>Hand over this office</a>
  return <><div className="of-page" data-body={bodyOf(office.scope)}><BodyTag scope={office.scope} />
    <PageHeading title={office.name} back={can.viewOffices ? <a className="back" href="/offices">Offices</a> : undefined} lead={office.description ? <span className="notes">{office.description}</span> : undefined} actions={(edit || handoverLink) ? <MoreMenu className="menu"><summary>More</summary><div className="menu-box">{edit && <a href={here('edit')}>Edit office</a>}{handoverLink}</div></MoreMenu> : undefined} />
    {edit}
    <ul className="of-chips" aria-label="At a glance">
      {office.archived && <li>Archived</li>}
      <li>{plural(office.seats, 'seat')}</li>
      <li className={held ? '' : 'of-warn'}>{held ? 'Held' : 'Vacant'}</li>
      {view.tasks && <li>{plural(openTasks, 'open task')}</li>}
    </ul>
    {office.archived && <Notice tone="warn" label="Archived.">This office is archived, so it cannot be changed or held. Its history is kept.</Notice>}
    {fixed && <Notice label="Fixed.">This is the Administrator office. Its name and the holder’s permissions are fixed, it cannot be archived, and its last holder cannot be ended.</Notice>}
    <nav aria-label="This office" className="of-tabs"><ul>{tabs.map((t) => <li key={t.id}><a href={`/offices/${office.id}?tab=${t.id}`} aria-current={t.id === tab ? 'page' : undefined}>{t.label}</a></li>)}</ul></nav>
    {tab === 'people' && <People view={view} admin={admin} manage={manage} dialog={dialog} here={here} zone={zone} />}
    {tab === 'tasks' && view.tasks && <Tasks officeId={office.id} tasks={view.tasks} archived={office.archived} dialog={dialog} here={here} now={new Date()} zone={zone} />}
    {tab === 'permissions' && admin && <Permissions admin={admin} manage={manage} officeId={office.id} />}
    {tab === 'mailboxes' && mailboxes && <Mailboxes officeId={office.id} list={mailboxes} clients={clients} archived={office.archived} dialog={dialog} here={here} />}
    {tab === 'sharing' && sharing && <Sharing view={sharing} old={await signInOld()} />}
    {tab === 'history' && view.history && <History history={view.history} officeId={office.id} cursor={cursor} now={new Date()} zone={zone} />}
  </div></>
}
