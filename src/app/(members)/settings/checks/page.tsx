import { lodgeZone } from '../../../../modules/lodge/zone'
import { getSettings } from '../../../../modules/lodge/service'
import { allowed as may } from '../../../../modules/offices/guard'
import { config } from '../../../../platform/config'
import { Notice, PageHeading, SignedOut, Sheet } from '../../../_ui/parts'
import { ScheduleStatus, lastTick, needsHelp } from '../cron'
import { TestEmail } from './test-email'

export const dynamic = 'force-dynamic'
const TITLE = 'Test email and scheduled work'

// Two things the lodge cannot see by looking: that email leaves, and that the hosting account calls Akrogon. Each says what happened.
/**
 * The checks page (`/settings/checks`): sends the test email and shows whether the scheduled call arrives. Permission: `settings.view` for the page and
 * `updates.manage` for the content (the hosting account's business); anyone else gets a plain notice.
 */
export default async function Checks() {
  const allowed = await getSettings('lodge').then(() => true, (error) => { if (error.message === 'FORBIDDEN') return false; throw error })
  if (!allowed) return <><PageHeading title={TITLE} /><SignedOut /></>
  if (!(await may('updates.manage'))) return <><PageHeading title={TITLE} /><Notice label="Not for you.">Whether email leaves and whether the hosting account calls Akrogon is for the person who looks after the hosting account. <a href="/settings">Back to the settings</a>.</Notice></>
  const last = await lastTick()
  return <>
    <PageHeading title={TITLE} lead={<>Check that Akrogon can do the two things the hosting account must help with. <a href="/settings">Back to the settings</a>.</>} />
    <Sheet title="Email" id="mail">
      {config().smtp
        ? <><p>Akrogon sends one short message to the address you gave when email was set up, and tells you what happened.</p><TestEmail /></>
        : <p>Email is not set up, so there is nothing to test. Until it is, a person who looks after the hosting account can sign in with the recovery file.</p>}
    </Sheet>
    <Sheet title="Scheduled work" id="schedule">
      <ScheduleStatus last={last} zone={await lodgeZone()} />
      <div className="acts"><a className="btn plain" href={`/settings/checks?checked=${Date.now()}#schedule`}>Check again</a>{needsHelp(last) && <a href="/settings#cron">How to add it</a>}</div>
    </Sheet>
  </>
}
