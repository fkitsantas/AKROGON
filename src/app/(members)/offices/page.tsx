// The list of offices of one body and who holds them, with a filter, ordering and the add and assign dialogs.
// Who may see it: offices.view in the body (checked here to decide what to draw, and by listOffices). Changes need offices.manage, checked again by each action's service.

import { Dialog } from '../../_ui/Dialog'
import { FilterBar } from '../../_ui/FilterBar'
import { bodyFrom } from '../../_ui/body'
import { Empty, Field, LinkButton, PageHeading, SignedOut } from '../../_ui/parts'
import { personMay } from '../../../modules/offices/guard'
import { listOffices } from '../../../modules/offices/service'
import { assignPersonAction, createOfficeAction, moveOfficeAction } from './actions'
import { ActionForm, CancelForm } from './forms'
import { holderLine, initials, plural } from './words'

export const dynamic = 'force-dynamic'

type Office = Awaited<ReturnType<typeof listOffices>>[number]
type Params = { q?: string; group?: string; dialog?: string; order?: string; body?: string }

// The address of this page with its filter, for the opener of a dialog in a browser without script.
const hereIn = (body: string, p: Params, more: Record<string, string> = {}) => {
  const query = new URLSearchParams(Object.entries({ body: body === 'lodge' ? undefined : body, q: p.q, group: p.group, ...more }).filter((e): e is [string, string] => !!e[1]))
  return `/offices${query.size ? `?${query}` : ''}`
}
const detail = (o: Office) => o.holders.length ? holderLine(o.holders) : 'Nobody holds it yet.'
const seats = (o: Office) => [o.seats > 1 && `${o.seats} seats`, o.deputies > 0 && plural(o.deputies, 'deputy', 'deputies')].filter(Boolean).join(', ')

/**
 * The Offices list (`/offices`). Permission: `offices.view`, checked here with personMay(); `offices.manage` only shows the add, assign and
 * reorder controls, and each of those actions checks it again. Read only on this page.
 */
export default async function Offices({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams
  const body = await bodyFrom(searchParams as Promise<Record<string, string | undefined>>)
  const here = (q: Params, more: Record<string, string> = {}) => hereIn(body, q, more)
  const base = here({})
  if (!(await personMay('offices.view', body))) return <><PageHeading title="Offices" /><SignedOut>Only someone who holds an office that may see the offices can open it.</SignedOut></>
  const all = await listOffices(body)
  const manage = await personMay('offices.manage', body)
  const active = all.filter((o) => !o.archived), archived = all.filter((o) => o.archived)
  const vacant = active.filter((o) => o.holders.length === 0)
  const q = (p.q ?? '').trim().toLowerCase(), group = p.group === 'vacant' ? 'vacant' : ''
  const text = (o: Office) => `${o.name} ${o.holders.join(' ')}`
  const shown = (o: Office) => (!q || text(o).toLowerCase().includes(q)) && (!group || o.holders.length === 0)
  const ordering = manage && p.order === '1' && active.length > 1

  const add = manage && <Dialog id="add" title="Add an office" opener="Add an office" open={p.dialog === 'add'} href={here(p, { dialog: 'add' })}>
    <ActionForm action={createOfficeAction} label="Add the office" closes>
      <input type="hidden" name="body" value={body} />
      <Field label="Name"><input name="name" required maxLength={120} autoComplete="off" data-first /></Field>
      <Field label="Seats" hint="How many people hold it at once"><input name="seats" type="number" min={1} max={20} defaultValue={1} required className="short" /></Field>
      <details className="of-fold"><summary>Add a description</summary>
        <Field label="What it is for (optional)"><textarea name="description" rows={3} maxLength={2000} /></Field>
      </details>
    </ActionForm>
    <CancelForm />
  </Dialog>

  const row = (o: Office, i: number) => {
    const free = o.holders.length === 0
    return <li key={o.id} className="of-row" data-text={text(o)} data-group={free ? 'vacant' : 'held'} hidden={!shown(o)}>
      <span className={free ? 'of-badge of-empty' : 'of-badge'} aria-hidden="true">{free ? '' : initials(o.holders[0] ?? '')}</span>
      <span className="of-who">
        {ordering ? <b id={`of-name-${o.id}`} tabIndex={-1}>{o.name}</b> : <a id={`of-name-${o.id}`} className="of-name" href={`/offices/${o.id}`}>{o.name}</a>}
        <span className="quiet">{detail(o)}{seats(o) && ` · ${seats(o)}`}</span>
      </span>
      {free && <b className="of-state">Vacant</b>}
      {ordering
        ? <span className="of-move">
          {i > 0 && <ActionForm action={moveOfficeAction} label={`Move ${o.name} up`} tone="plain" toastText={`${o.name} moved up.`} then={[`of-name-${o.id}`]}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="direction" value="up" /></ActionForm>}
          {i < active.length - 1 && <ActionForm action={moveOfficeAction} label={`Move ${o.name} down`} tone="plain" toastText={`${o.name} moved down.`} then={[`of-name-${o.id}`]}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="direction" value="down" /></ActionForm>}
        </span>
        : <>
          {manage && free && <Dialog id={`assign-${o.id}`} title={`Assign a person to ${o.name}`} opener={`Assign ${o.name}`} short="Assign" open={p.dialog === `assign-${o.id}`} href={here(p, { dialog: `assign-${o.id}` })}>
            <ActionForm action={assignPersonAction} label="Assign" closes then={[`of-name-${o.id}`]}>
              <input type="hidden" name="id" value={o.id} /><input type="hidden" name="capacity" value="holder" /><input type="hidden" name="seat" value="1" />
              <Field label="Email address" hint="They sign in with this address. Use a personal address, not one shared by the lodge."><input name="email" type="email" required maxLength={120} autoComplete="off" data-first /></Field>
            </ActionForm>
            <CancelForm />
          </Dialog>}
          <span className="of-chev" aria-hidden="true" />
        </>}
    </li>
  }

  return <><div className="of-page">
    <PageHeading title="Offices" lead={`The posts of your ${body} and the people who hold them.`} actions={add || undefined} />
    <>
      {active.length < 6 && <p className="of-summary"><>{plural(active.length, 'office')}{vacant.length === 0 ? ', every one held' : <>, <a href={here({ ...p, q: '', group: 'vacant' })}>{vacant.length} vacant</a></>}</></p>}
      {active.length >= 6 && <FilterBar target="of-list" summary={<>{plural(active.length, 'office')}{vacant.length === 0 ? ', every one held' : <>, <a href={here({ ...p, q: '', group: 'vacant' })}>{vacant.length} vacant</a></>}</>} label="Find an office or a person" noun="offices" chips={[{ value: 'vacant', label: 'Vacant' }]} q={p.q ?? ''} group={group} />}
      <section className="sheet of-sheet" aria-label="The offices">
        <ul id="of-list" className="of-list" aria-busy="false">{active.map(row)}</ul>
        {active.filter(shown).length === 0 && <Empty>No office or person matches. <a href={base}>Show every office</a>.</Empty>}
      </section>
      {archived.length > 0 && !ordering && <details className="of-fold sheet"><summary>Archived offices ({archived.length})</summary>
        <ul className="of-list">{archived.map((o) => <li key={o.id} className="of-row of-old"><span className="of-badge of-empty" aria-hidden="true" /><span className="of-who"><a className="of-name" href={`/offices/${o.id}`}>{o.name}</a><span className="quiet">Archived. Kept with its history; it cannot be held or changed.</span></span><span className="of-chev" aria-hidden="true" /></li>)}</ul>
      </details>}
      {manage ? <div className="acts of-more">
        {active.length > 1 && (ordering ? <LinkButton href={here(p)} plain>Done changing the order</LinkButton> : <LinkButton href={here({ ...p }, { order: '1' })} plain>Change the order</LinkButton>)}
      </div> : <p className="quiet">To change offices, ask the Administrator.</p>}
    </>
  </div></>
}
