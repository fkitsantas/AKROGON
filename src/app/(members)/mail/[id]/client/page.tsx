import { currentPerson } from '../../../../../modules/auth/session'
import { clientAccessOf } from '../../../../../modules/mailbox/client-grants'
import { Notice, PageHeading, SignedOut } from '../../../../_ui/parts'
import { NOT_HERE } from '../../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Use your own mail client'

// The page that asks first. It shows no password and no server: only a button, which posts to the reveal route. Without a live grant it says what any missing mailbox says.
// The grant is read again by the reveal; this page is display only.
export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!(await currentPerson().catch(() => null))) return <><PageHeading title={TITLE} /><SignedOut /></>
  const access = await clientAccessOf(id).catch(() => null)
  if (!access) return <><PageHeading title={TITLE} back={<a href="/mail">Back to the mailboxes</a>} /><Notice tone="warn" label="Not available.">{NOT_HERE}</Notice></>
  return <>
    <PageHeading title={TITLE} back={<a href={`/mail/${id}`}>Back to the mailbox</a>} lead={`The ${access.office} mailbox, ${access.address}.`} />
    <Notice label="Before you continue.">The Administrator has allowed you to set this mailbox up in your own mail client. The next page shows its password once. It is not sent by email and is not shown again unless you ask again. Each time you ask is written in the history, and the Administrators are told. Make sure nobody can see your screen, and do not copy it anywhere that others can read. If you stop holding this office, the Administrator will change the password.</Notice>
    <form method="post" action={`/mail/${id}/client/reveal`}>
      <button type="submit" className="btn">Show me the login settings</button>
    </form>
    <p><a href={`/mail/${id}`}>No, go back</a></p>
  </>
}
