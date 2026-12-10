import { lodgeZone } from '../../../../modules/lodge/zone'
import { getSettings } from '../../../../modules/lodge/service'
import { allowed as may } from '../../../../modules/offices/guard'
import { config } from '../../../../platform/config'
import { Members } from '../../../_ui/Members'
import { Notice, PageHeading, SignedOut, Sheet } from '../../../_ui/parts'
import { ScheduleStatus, lastTick } from '../cron'
import { TestEmail } from './test-email'

export const dynamic = 'force-dynamic'
const TITLE = 'Test email and scheduled work'

// Two things the lodge cannot see by looking: that email leaves, and that the hosting account calls Akrogon. Each says what happened.
export default async function Checks() {
  const allowed = await getSettings().then(() => true, (error) => { if (error.message === 'FORBIDDEN') return false; throw error })
  if (!allowed) return <Members title={TITLE} current="/settings"><PageHeading title={TITLE} /><SignedOut /></Members>
  if (!(await may('updates.manage'))) return <Members title={TITLE} current="/settings"><PageHeading title={TITLE} /><Notice label="Not for you.">Whether email leaves and whether the hosting account calls Akrogon is for the person who looks after the hosting account. <a href="/settings">Back to the settings</a>.</Notice></Members>
  const last = await lastTick()
  return <Members title={TITLE} current="/settings">
    <PageHeading title={TITLE} lead={<>Check that Akrogon can do the two things the hosting account must help with. <a href="/settings">Back to the settings</a>.</>} />
    <Sheet title="Email" id="mail">
      {config().smtp
        ? <><p>Akrogon sends one short message to the address you gave when email was set up, and tells you what happened.</p><TestEmail /></>
        : <p>Email is not set up, so there is nothing to test. Until it is, a person who looks after the hosting account can sign in with the recovery file.</p>}
    </Sheet>
    <Sheet title="Scheduled work" id="schedule">
      <ScheduleStatus last={last} zone={await lodgeZone()} />
      <div className="acts"><a className="btn plain" href={`/settings/checks?checked=${Date.now()}#schedule`}>Check again</a><a href="/settings#cron">How to add it</a></div>
    </Sheet>
  </Members>
}
