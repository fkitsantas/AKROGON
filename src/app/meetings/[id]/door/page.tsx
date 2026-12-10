import { currentPerson } from '../../../../modules/auth/session'
import { doorSheetOf } from '../../../../modules/meetings/door'
import { Members } from '../../../_ui/Members'
import { DataTable, Empty, LinkButton, Notice, PageHeading, Sheet, SignedOut } from '../../../_ui/parts'

export const dynamic = 'force-dynamic'
const TITLE = 'At the door'

// The door officers' sheet, as a page that prints as it is (the browser's Print, no script needed) and as a PDF made on request. Names only.
export default async function Door({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><SignedOut /></Members>
  let s
  try { s = await doorSheetOf(id) } catch { return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><Notice tone="warn" label="Not found.">This meeting cannot be found, it is cancelled, or you may not see its door sheet.</Notice></Members> }
  const o = s.diningOffered
  return <Members title={`${TITLE}: ${s.title}`} current="/meetings">
    <PageHeading title={`At the door: ${s.title}`} back={<a href={`/meetings/${id}`}>The meeting</a>} lead={<>{s.when}{s.place ? `, ${s.place}` : ''}</>} actions={<LinkButton href={`/meetings/${id}/door/pdf`}>Download as PDF</LinkButton>} />
    {!s.sent && <Notice label="Not sent yet.">The summons has not been sent, so nobody has been asked.</Notice>}
    <Sheet title="Numbers" id="numbers"><dl><dt>Members expected</dt><dd>{s.expected.length}</dd><dt>Guests</dt><dd>{s.guests}</dd>{o && <><dt>Dining</dt><dd>{s.dining}</dd></>}</dl></Sheet>
    <Sheet title="Expected" id="expected">
      {s.expected.length ? <DataTable id="expected-table" caption="Members who said they will come" head={['Member', ...(o ? ['Dining'] : []), 'Guests', 'Their names']}>
        {s.expected.map((r, i) => <tr key={i}><th scope="row">{r.name}</th>{o && <td>{r.dining === true ? 'Yes' : r.dining === false ? 'No' : ''}</td>}<td>{r.guests}</td><td>{r.guestNote}</td></tr>)}
      </DataTable> : <Empty>Nobody has said they will come.</Empty>}
    </Sheet>
    <Sheet title="Visitors announced" id="visitors">
      {s.visitors.length ? <DataTable id="visitors-table" caption="Visitors recorded for this meeting" head={['Visitor', 'Lodge']}>{s.visitors.map((v, i) => <tr key={i}><th scope="row">{v.name}</th><td>{v.lodge}</td></tr>)}</DataTable> : <Empty>No visitors are recorded.</Empty>}
    </Sheet>
    <Sheet title="Apologies" id="apologies">{s.apologies.length ? <ul>{s.apologies.map((n, i) => <li key={i}>{n}</li>)}</ul> : <Empty>None.</Empty>}</Sheet>
    <Sheet title="Not yet replied" id="no-reply">{s.noReply.length ? <ul>{s.noReply.map((n, i) => <li key={i}>{n}</li>)}</ul> : <Empty>None.</Empty>}</Sheet>
    <p className="quiet">The replies may change after you open this page. Open it again to see them.</p>
  </Members>
}
