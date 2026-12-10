import { lodgeZone } from '../../modules/lodge/zone'
import { dateTimeIn } from '../../platform/zone'
import { emailIsSetUp } from '../../platform/readiness'
import { currencies, dateFormats, languages, timezones } from '../../modules/lodge/schemas'
import { currentLook, getSettings, getShared } from '../../modules/lodge/service'
import { openBodies } from '../../modules/offices/bodies'
import { allowed } from '../../modules/offices/guard'
import { bodyFrom, hrefIn } from '../_ui/body'
import { Members } from '../_ui/Members'
import { Notice, PageHeading, SignedOut, Sheet } from '../_ui/parts'
import { JumpList } from './JumpList'
import { Cron, lastTick, schedule } from './cron'
import { BodiesAdmin } from './bodies'
import { FilesSpace } from './files-space'
import { LookChoice } from './look'
import { SettingsForm } from './settings-form'
import { SharedForm } from './shared-form'

export const dynamic = 'force-dynamic'

const jumps = (body: string) => [{ id: 'lodge-h', label: `The ${body}` }, { id: 'year-h', label: 'Financial year' }, { id: 'shared-h', label: 'Money, dates and time' }, { id: 'look-h', label: 'Look' }, { id: 'email', label: 'Email' }, { id: 'cron', label: 'Scheduled work' }, { id: 'checks', label: 'Check that it works', apart: true }]

/**
 * /settings: the details of the lodge or chapter, shared choices, look, files space, bodies, email and scheduled work. The service decides who may see it (the page only renders); the
 * forms are read-only for a person who may not edit. Host sections show only to a person who may manage updates; the services check again.
 */
export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const body = await bodyFrom(searchParams)
  const TITLE = body === 'lodge' ? 'Lodge settings' : 'Chapter settings'
  const here = hrefIn('/settings', body)
  // The service decides who may see this. Nothing is shown to anyone it refuses.
  const settings = await getSettings(body).catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!settings) return <Members title={TITLE} current={here}><PageHeading title={TITLE} /><SignedOut /></Members>
  const [host, mayEdit] = await Promise.all([allowed('updates.manage'), allowed('settings.edit', body)]) // display only: every service checks again
  const [shared, mayShare, bodies] = await Promise.all([getShared(body), allowed('settings.edit', 'installation'), openBodies()])
  const last = host ? await lastTick() : undefined
  const zone = await lodgeZone()
  const time = (value: string) => dateTimeIn(value, zone)
  const email = emailIsSetUp()
  // Short and in plain words, never a wizard: this page is where the lodge keeps these things, not a step that has to be finished.
  const open = [
    settings.values.jurisdiction === '' && <a key="d" href="#lodge-h">the {body}&rsquo;s details</a>,
    !email && <a key="e" href="#email">email</a>,
    host && schedule(last) !== 'running' && <a key="s" href="#cron">scheduled work</a>,
  ].filter(Boolean)
  return <Members title={TITLE} current={here}>
    <PageHeading title={TITLE} lead={<>{settings.updatedAt ? `Last saved ${time(settings.updatedAt)}.` : 'Nothing has been saved yet.'} Every change is recorded in the <a href={hrefIn('/audit', body)}>history</a>.</>} />
    {open.length > 0 && <Notice label="Still to do:">{open.map((item, i) => <span key={i}>{i > 0 && (i === open.length - 1 ? ' and ' : ', ')}{item}</span>)}.</Notice>}
    <div className="sidelayout">
    <JumpList items={jumps(body).filter((j) => host || !['cron', 'checks'].includes(j.id))} />
    <div>
    <SettingsForm initial={{ values: settings.values, version: settings.version }} body={body} readOnly={!mayEdit} />
    <SharedForm initial={{ values: shared.values, version: shared.version }} lists={{ currencies, timezones, dateFormats: [...dateFormats], languages: [...languages] }} body={body} both={bodies.length > 1} readOnly={!mayShare} />
    <LookChoice current={await currentLook()} readOnly={!mayEdit} />
    <FilesSpace />
    <BodiesAdmin body={body} />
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
  </Members>
}
