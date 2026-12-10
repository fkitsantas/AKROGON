import { lodgeZone } from '../../../modules/lodge/zone'
import { dateTimeIn } from '../../../platform/zone'
import { emailIsSetUp } from '../../../platform/readiness'
import { currencies, dateFormats, languages, timezones } from '../../../modules/lodge/schemas'
import { currentLook, getSettings } from '../../../modules/lodge/service'
import { allowed } from '../../../modules/offices/guard'
import { Notice, PageHeading, SignedOut, Sheet } from '../../_ui/parts'
import { JumpList } from './JumpList'
import { Cron, lastTick, schedule } from './cron'
import { LookChoice } from './look'
import { SettingsForm } from './settings-form'

export const dynamic = 'force-dynamic'
const TITLE = 'Lodge settings'

const JUMPS = [{ id: 'lodge-h', label: 'The lodge' }, { id: 'money-h', label: 'Money and dates' }, { id: 'time-h', label: 'Language and time' }, { id: 'look-h', label: 'Look' }, { id: 'email', label: 'Email' }, { id: 'cron', label: 'Scheduled work' }, { id: 'checks', label: 'Check that it works', apart: true }]

/**
 * The Settings page (`/settings`): the lodge's details, its look, email, and the scheduled-work status. Permission: `settings.view` (getSettings);
 * a person without it sees the sign-in page. Scheduled work and the checks are shown only to `updates.manage`; editing needs `settings.edit`.
 */
export default async function Settings() {
  // The service decides who may see this. Nothing is shown to anyone it refuses.
  const settings = await getSettings().catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!settings) return <><PageHeading title={TITLE} /><SignedOut /></>
  const [host, mayEdit] = await Promise.all([allowed('updates.manage'), allowed('settings.edit')]) // display only: every service checks again
  const last = host ? await lastTick() : undefined
  const zone = await lodgeZone()
  const time = (value: string) => dateTimeIn(value, zone)
  const email = emailIsSetUp()
  // Short and in plain words, never a wizard: this page is where the lodge keeps these things, not a step that has to be finished.
  const open = [
    settings.updatedAt === null && <a key="d" href="#lodge-h">the lodge&rsquo;s details</a>,
    !email && <a key="e" href="#email">email</a>,
    host && schedule(last) !== 'running' && <a key="s" href="#cron">scheduled work</a>,
  ].filter(Boolean)
  return <>
    <PageHeading title={TITLE} lead={<>{settings.updatedAt ? `Last saved ${time(settings.updatedAt)}.` : 'Nothing has been saved yet.'} Every change is recorded in the <a href="/audit">history</a>.</>} />
    {open.length > 0 && <Notice label="Still to do:">{open.map((item, i) => <span key={i}>{i > 0 && (i === open.length - 1 ? ' and ' : ', ')}{item}</span>)}.</Notice>}
    <div className="sidelayout">
    <JumpList items={JUMPS.filter((j) => host || !['cron', 'checks'].includes(j.id))} />
    <div>
    <SettingsForm initial={{ values: settings.values, version: settings.version }} lists={{ currencies, timezones, dateFormats: [...dateFormats], languages: [...languages] }} readOnly={!mayEdit} />
    <LookChoice current={await currentLook()} readOnly={!mayEdit} />
    <Sheet title="Email" id="email">
      <p className="quiet">Akrogon emails each person a code to sign them in.</p>
      <p className="se-status"><span className={email ? 'state ok' : 'state warn'}><span aria-hidden="true">{email ? '✓' : '!'} </span>{email ? 'OK' : 'To do'}.</span> {email
        ? 'Akrogon can send sign-in codes. The test is further down.'
        : 'Email is not set up, so sign-in codes cannot be emailed. Until it is, a person who looks after the hosting account can sign in with the recovery file.'}</p>
      {email || (host ? <details className="how"><summary>How to add email now</summary><p>Setup is closed, and Settings cannot add a mail account yet. Whoever looks after the hosting account adds an <code>smtp</code> block to the file <code>shared/config.json</code>, as in <code>launcher/config.example.json</code>, then Akrogon uses it.</p></details> : <p className="quiet">Ask the person who looks after the hosting account to add it.</p>)}
    </Sheet>
    {host && <Cron last={last} />}
    {host && <Sheet title="Check that it works" id="checks">
      <p className="quiet">Send a test email and see whether the scheduled call is arriving. It opens in a new tab, so nothing you have typed above is lost.</p>
      <div className="acts"><a className="btn plain" href="/settings/checks" target="_blank" rel="noopener">Test email and scheduled work (opens in a new tab)</a></div>
    </Sheet>}
    </div>
    </div>
  </>
}
