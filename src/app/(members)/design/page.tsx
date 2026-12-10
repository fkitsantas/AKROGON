import { personMayAnywhere } from '../../../modules/offices/guard'
import { shellView } from '../../../modules/offices/shell'
import { ActionButton } from '../../_ui/ActionButton'
import { Dialog } from '../../_ui/Dialog'
import { FilterBar } from '../../_ui/FilterBar'
import { SaveBar } from '../../_ui/SaveBar'
import { StatusPoll } from '../../_ui/StatusPoll'
import { Stepper } from '../../_ui/Stepper'
import { Field, Notice, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { demoAction } from './actions'
import { ToastDemo } from './demos'

export const dynamic = 'force-dynamic'
const TITLE = 'Design parts'
const ROWS = [
  { id: 'wreaths', text: 'Order the wreaths', group: 'open' }, { id: 'minutes', text: 'Send the minutes', group: 'open' },
  { id: 'dues', text: 'Collect the dues', group: 'done' }, { id: 'hall', text: 'Book the hall', group: 'done' },
]

// One example of each shared part (docs/ui-parts.md). It is not in the menu and changes nothing: the action only waits.
/** The design examples page (`/design`). Shown to a person who holds `settings.edit` (checked with personMay); anyone else sees a plain notice. */
export default async function Design({ searchParams }: { searchParams: Promise<{ dialog?: string; q?: string; group?: string }> }) {
  if (!(await personMayAnywhere('settings.edit'))) {
    const signedIn = !!(await shellView()).person
    return <><PageHeading title={TITLE} />{signedIn ? <Notice tone="info" label="Not for you"><p>This page is for people who can change the lodge settings.</p></Notice> : <SignedOut />}</>
  }
  const { dialog, q = '', group = '' } = await searchParams
  const matches = (r: (typeof ROWS)[number]) => (!q || r.text.toLowerCase().includes(q.toLowerCase())) && (!group || r.group === group) // what the page does without JavaScript
  return <>
    <PageHeading title={TITLE} lead="One example of each shared part. Nothing here is saved." />
    <Sheet title="A button with its own progress">
      <form action={demoAction}><div className="acts"><ActionButton working="Saving…">Save the example</ActionButton></div></form>
    </Sheet>
    <Sheet title="A window">
      <Dialog id="assign" title="Assign a person" opener="Assign a person" open={dialog === 'assign'} href={`?${new URLSearchParams([...(q ? [['q', q]] : []), ...(group ? [['group', group]] : []), ['dialog', 'assign']])}`}>
        <form action={demoAction}>
          <Field label="Email address"><input data-first name="email" type="email" autoComplete="off" /></Field>
          <div className="acts"><ActionButton working="Assigning…">Assign</ActionButton></div>
        </form>
      </Dialog>
    </Sheet>
    <Sheet title="A message with Undo"><ToastDemo /></Sheet>
    <Sheet title="Steps"><Stepper names={['Choose', 'Check', 'Done']} at={2} label="The steps of the example" /></Sheet>
    <Sheet title="Unsaved changes">
      <form id="example-form" action={demoAction}>
        <Field label="Name of the example"><input name="name" defaultValue="Original" /></Field>
        <Field label="A second field"><input name="other" defaultValue="" /></Field>
        <div className="acts"><ActionButton working="Saving…">Save the example</ActionButton></div>
      </form>
      <SaveBar form="example-form" what="the example" />
    </Sheet>
    <Sheet title="Filters">
      <FilterBar target="example-rows" label="Search the tasks" noun="tasks" chips={[{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }]} q={q} group={group} />
      <ul id="example-rows" className="rows">{ROWS.map((r) => <li key={r.id} hidden={!matches(r)} data-text={r.text} data-group={r.group}>{r.text}<span className="quiet">{r.group === 'done' ? 'Done' : 'Open'}</span></li>)}</ul>
    </Sheet>
    <Sheet title="Following a job">
      <p className="quiet">This example asks /api/health, which has no phases, so it shows the waiting words. A real job answers phase, step, of, done.</p>
      <StatusPoll url="/api/health" label="Checking the site" />
    </Sheet>
  </>
}
