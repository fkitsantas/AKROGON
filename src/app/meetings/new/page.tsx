// Page to add one meeting to a calendar the person may edit (meetings.edit). The form posts to createMeetingAction, whose service checks the permission again.

import { currentPerson } from '../../../modules/auth/session'
import { lodgeZone } from '../../../modules/lodge/zone'
import { Members } from '../../_ui/Members'
import { Notice, PageHeading, SignedOut } from '../../_ui/parts'
import { calendarsOf, chosenBody } from '../me'
import { zoneShort } from '../../../platform/zone'
import { BodySwitch, MeetingForm } from '../parts'

export const dynamic = 'force-dynamic'
const TITLE = 'Add a meeting'

/** The add-meeting page (Server Component). */
export default async function NewMeeting({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><SignedOut /></Members>
  const { edit } = await calendarsOf()
  const body = chosenBody((await searchParams).body, edit)
  if (!body) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} back={<a href="/meetings">The calendar</a>} /><Notice label="Not for you.">Only an office that plans meetings can add one. Ask the Secretary, or the Administrator if you should.</Notice></Members>
  const zone = await lodgeZone()
  return <Members title={TITLE} current="/meetings">
    <PageHeading title={`${TITLE} to the ${body} calendar`} back={<a href={`/meetings?body=${body}`}>The calendar</a>} lead={<>One meeting. For a whole season, <a href={`/meetings/pattern?body=${body}`}>make the season from a pattern</a>. You choose the work to be done on the meeting&rsquo;s own page.</>} />
    <BodySwitch bodies={edit} current={body} path="/meetings/new" />
    <section className="sheet"><MeetingForm body={body} zoneName={zoneShort(new Date(), zone)} /></section>
  </Members>
}
