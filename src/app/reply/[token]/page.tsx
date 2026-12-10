// The page behind the link in a summons email. The link's token is the only credential: it lets a member reply to one summons and signs nobody in.

import { isToken } from '../../../modules/auth/session'
import { replyLinkFor } from '../../../modules/meetings/summons'
import { Solo } from '../../_ui/Solo'
import { Notice } from '../../_ui/parts'
import { replyByLinkAction } from '../../(members)/meetings/summons-actions'
import { Facts, nameOfMeeting, repliedSentence, ReplyBy, ReplyForm } from '../../(members)/meetings/reply-form'
import { BODY_WORDS } from '../../(members)/meetings/words'

export const dynamic = 'force-dynamic'

// The page of the link in a summons email. The token is in this address and nowhere else; the page tells the browser to send no referrer (and the proxy keeps it out of caches and search engines).
// Opening it changes nothing: only the form does, and it records the reply and signs nobody in. Every way a link can be unusable has the one answer, and says nothing about who or what it was for.
/** The reply-link page (Server Component). One answer for every unusable link. */
export default async function Reply({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const meta = <><meta name="referrer" content="no-referrer" /><meta name="robots" content="noindex" /></>
  const m = isToken(token) ? await replyLinkFor(token).catch(() => null) : null
  if (!m) return <Solo title="Reply to a summons" narrow>
    {meta}
    <h1>This link does not work</h1>
    <Notice tone="warn" label="Cannot be used.">The meeting may be over or cancelled, or the link may have been replaced. Nothing was changed. If you think this is a mistake, ask the Secretary. You can also reply from the members’ area once you have signed in.</Notice>
    <p><a className="btn plain" href="/sign-in">Sign in</a></p>
  </Solo>
  return <Solo title="Reply to a summons" narrow>
    {meta}
    <h1>{BODY_WORDS[m.lodge]}: {nameOfMeeting(m)}</h1>
    <Facts m={m} />
    <ReplyBy m={m} body={m.lodge} />
    <p><b>{repliedSentence(m)}</b></p>
    <ReplyForm m={m} action={replyByLinkAction} hidden={<input type="hidden" name="token" value={token} />} />
    <p className="quiet">This link is for you alone. It lets you answer this summons and nothing else, and it does not sign you in.</p>
  </Solo>
}
