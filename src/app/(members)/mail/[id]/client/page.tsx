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
    <PageHeading title={TITLE} back={<a href={`/mail/${id}`}>Back to the mailbox</a>} lead={`The Administrator has allowed you to set up the ${access.office} mailbox, ${access.address}, in your own mail client.`} />
    {access.shown
      ? <Notice tone="warn" label="Already shown.">The login was shown once. To see it again, ask the Administrator to allow one more view.</Notice>
      : <>
        <ul>
          <li>The password is shown once. It is not emailed.</li>
          <li>Each view is written in the history, and the Administrators are told.</li>
          <li>Make sure nobody can see your screen.</li>
        </ul>
        <form method="post" action={`/mail/${id}/client/reveal`}>
          <button type="submit" className="btn">Show the password once</button>
        </form>
      </>}
    <p><a href={`/mail/${id}`}>Go back</a></p>
  </>
}
