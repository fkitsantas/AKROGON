// The list of handovers of one body, the ones waiting for this person first.
// Who may see which: listTransfers returns only the handovers the person manages, holds the office of, or must approve; this page only renders them.

import { currentPerson } from '../../modules/auth/session'
import { listTransfers, transferView } from '../../modules/transfers/service'
import { bodyFrom, hrefIn } from '../_ui/body'
import { Members } from '../_ui/Members'
import { Empty, LinkButton, Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../_ui/parts'
import { lodgeZone } from '../../modules/lodge/zone'
import { whoAmI } from './me'
import { day, stateWord, waits, type View } from './words'

export const dynamic = 'force-dynamic'
const TITLE = 'Handovers'

type Listed = Awaited<ReturnType<typeof listTransfers>>[number]
const seatOf = (v: View | null) => (v && v.seat > 1 ? `, seat ${v.seat}` : '')

// What waits comes first: the handovers that need THIS person, then the others, then the last that ended. The list is the engine's own (who may see
// what), and each open one is read again for what it waits for.
export default async function Handovers({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const body = await bodyFrom(searchParams)
  const here = hrefIn('/handovers', body)
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current={here}><PageHeading title={TITLE} /><SignedOut /></Members>
  const me = await whoAmI(person, body)
  const zone = await lodgeZone()
  let rows: Listed[] | null = null, broken = false
  try { rows = await listTransfers(body) } catch (error) { if ((error as Error).message !== 'FORBIDDEN') { broken = true; console.error('Handovers failed:', (error as { code?: string }).code ?? (error as Error).name) } }
  const open = (rows ?? []).filter((r) => r.open).slice(0, 60)
  const views = await Promise.all(open.map((r) => transferView(r.id).catch(() => null)))
  const items = open.map((r, i) => ({ r, v: views[i] ?? null })).map((x) => ({ ...x, w: x.v ? waits(x.v, me) : null }))
  const mine = items.filter((x) => x.w?.mine), others = items.filter((x) => !x.w?.mine)
  const ended = (rows ?? []).filter((r) => !r.open)
  const row = ({ r, v, w }: (typeof items)[number], yours: boolean) => <Row key={r.id}
    name={<a href={`/handovers/${r.id}`}>{r.office.name}{seatOf(v)}: to {r.incomingEmail}</a>}
    detail={<>{w?.line ?? 'Open it to see where it stands.'}{r.effectiveAt && <> Planned for {day(r.effectiveAt, zone)}.</>}</>}
    state={yours ? 'Needs you' : v ? stateWord(v) : stateWord({ displayStatus: r.status, held: r.held })} tone={yours ? 'warn' : undefined} />
  return <Members title={TITLE} current={here}>
    <PageHeading title={TITLE} lead={<>An office moves from one person to another during the year. The office keeps its records. Access moves only when the handover is completed. Your <a href="/notices">notices</a> include these handovers.</>} actions={me.manage ? <LinkButton href={hrefIn('/handovers/new', body)}>Start a handover</LinkButton> : undefined} />
    {broken && <Notice tone="warn" label="Not available now.">The handovers cannot be read at the moment. Try again in a minute.</Notice>}
    {rows === null && !broken && <Notice label="Nothing to show.">Handovers are shown to people who manage them, to the holder of the office that is being handed over, and to the people who must approve. You are none of these at the moment. Your notices are still there.</Notice>}
    {rows !== null && !items.length && <Empty>{me.manage ? 'No handover is open. When an office changes hands, start it here: the present holder and the Master approve, the new holder is invited by email, and access moves only when you complete the handover.' : 'No handover is open for your offices.'}</Empty>}
    {mine.length > 0 && <Sheet title={`Waiting for you (${mine.length})`} id="mine"><Rows>{mine.map((x) => row(x, true))}</Rows></Sheet>}
    {others.length > 0 && <Sheet title={mine.length ? `Other open handovers (${others.length})` : `Open handovers (${others.length})`} id="others"><Rows>{others.map((x) => row(x, false))}</Rows></Sheet>}
    {ended.length > 0 && <Sheet title="Ended lately" id="ended"><Rows>{ended.map((r) => <Row key={r.id} name={<a href={`/handovers/${r.id}`}>{r.office.name}: to {r.incomingEmail}</a>} state={stateWord({ displayStatus: r.status, held: false })} />)}</Rows></Sheet>}
  </Members>
}
