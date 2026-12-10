// A member's own page of summonses and replies for one body.
// Who may see it: a signed-in member linked to a record in the body; myMeetings refuses anyone else and the page says so. The reply goes through replyInAppAction.

import { currentPerson } from '../../../modules/auth/session'
import { myMeetings, type MyMeeting } from '../../../modules/meetings/summons'
import { Members } from '../../_ui/Members'
import { BodyTabs } from '../../_ui/BodyTabs'
import { bodyChoice } from '../../_ui/body'
import { Empty, Notice, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { Facts, nameOfMeeting, ReplyBy, ReplyForm } from '../reply-form'
import { replyInAppAction } from '../summons-actions'
import { BODY_WORDS } from '../words'

export const dynamic = 'force-dynamic'
const TITLE = 'My meetings'

// A member's own page: the summonses of the meetings of the body (the lodge's, or the chapter's with ?body=chapter), and the member's reply to each. The service refuses a person who is not a linked member of the body.
/** The page of the member's own meetings (Server Component). */
export default async function MyMeetings({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/meetings/mine"><PageHeading title={TITLE} /><SignedOut /></Members>
  const { body, bodies } = await bodyChoice(searchParams)
  let list: MyMeeting[] | null = null, broken = false
  try { list = await myMeetings(body) } catch (error) { if ((error as Error).message !== 'FORBIDDEN') { broken = true; console.error('Meetings failed:', (error as { code?: string }).code ?? (error as Error).name) } }
  return <Members title={TITLE} current="/meetings/mine">
    <PageHeading title={`${BODY_WORDS[body]}: my meetings`} lead="The meetings you have been summoned to. Tell the Secretary whether you will come, and whether you will dine." />
    <BodyTabs bodies={bodies} body={body} path="/meetings/mine" label="Which body’s meetings" />
    {broken && <Notice tone="warn" label="Not available now.">Your meetings cannot be read at the moment. Try again in a minute.</Notice>}
    {list === null && !broken && <Notice label="Members only.">This page is for members of the {(BODY_WORDS[body] ?? '').toLowerCase()} whose sign-in is linked to their record. Ask the Secretary to invite you if you think you should see it.</Notice>}
    {list?.length === 0 && <Empty>No summons has been sent for a coming meeting yet.</Empty>}
    {list?.map((m) => <Sheet key={m.id} title={nameOfMeeting(m)} id={`m-${m.id}`}>
      <Facts m={m} />
      <ReplyBy m={m} body={body} />
      <p>{m.reply ? <b>You have replied: {m.reply.attending === 'yes' ? 'coming' : 'not coming'}{m.reply.attending === 'yes' && m.diningOffered && m.reply.dining !== null ? (m.reply.dining ? ', dining' : ', not dining') : ''}.</b> : <b>You have not replied yet.</b>}</p>
      <ReplyForm m={m} action={replyInAppAction} hidden={<input type="hidden" name="id" value={m.id} />} />
    </Sheet>)}
  </Members>
}
