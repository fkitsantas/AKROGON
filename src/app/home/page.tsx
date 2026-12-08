import { currentPerson } from '../../modules/auth/session'
import { allowed } from '../../modules/offices/guard'
import { menuFor } from '../../modules/offices/menu'
import { officesHeld } from '../../modules/offices/shell'
import { backups } from '../../modules/pilot/backups'
import { updatesView } from '../../modules/updates/service'
import { config } from '../../platform/config'
import { Members } from '../_ui/Members'
import { Notice, PageHeading, Row, Rows, Sheet, SignedOut } from '../_ui/parts'

export const dynamic = 'force-dynamic'
const TITLE = 'Home'
const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

// Only what is really there. Each part is shown to a person whose office allows it, and its service checks again when it is read.
async function Akrogon() {
  const [mayBackups, mayUpdates, maySettings] = await Promise.all((['backups.manage', 'updates.manage', 'settings.view'] as const).map((p) => allowed(p).catch(() => false)))
  if (!mayBackups && !mayUpdates && !maySettings) return null
  const last = mayBackups ? await backups().then((files) => files.map((f) => f.at).sort().at(-1) ?? null, () => undefined) : null
  const view = mayUpdates ? await updatesView().catch(() => null) : null
  const ready = view?.check?.available && view.newer(view.check.available.version, view.running) ? view.check.available.version : null
  return <Sheet title="Akrogon itself" id="akrogon">
    <Rows>
      {mayBackups && <Row name={<a href="/backups">Last backup</a>} detail={last === undefined ? 'The list could not be read.' : last ? time(last) : 'No backup has been made yet.'} state={last ? 'Kept here' : last === null ? 'None yet' : 'Unknown'} tone={last ? 'ok' : 'warn'} />}
      {mayUpdates && <Row name={<a href="/updates">Updates</a>} detail={view ? `Running ${view.running}.${view.check ? ` Last checked ${time(view.check.at)}.` : ' Not checked yet.'}` : 'The state could not be read.'} state={ready ? `${ready} is ready` : view?.check && !view.check.error ? 'Up to date' : 'Not known'} tone={ready ? 'warn' : view?.check && !view.check.error ? 'ok' : undefined} />}
      {maySettings && <Row name={<a href="/settings">Email</a>} detail={config().smtp ? 'Sign-in codes are emailed.' : 'Sign-in codes cannot be emailed.'} state={config().smtp ? 'Set up' : 'Not set up'} tone={config().smtp ? 'ok' : 'warn'} />}
    </Rows>
  </Sheet>
}

export default async function Home() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/home"><PageHeading title={TITLE} /><SignedOut /></Members>
  const held = await officesHeld(person.id).catch(() => null)
  return <Members title={TITLE} current="/home">
    <PageHeading title={TITLE} lead={<>You are signed in as <strong>{person.email}</strong>.</>} />
    {held === null && <Notice tone="warn" label="Not available now.">Your offices cannot be shown at the moment. Try again later.</Notice>}
    {held?.length === 0 && <Notice label="No office yet.">Signing in proves that this address is yours. It gives no access: the lodge must give you an office.</Notice>}
    {held?.map((h, i) => {
      const links = menuFor([h.permissions], false).links
      return <Sheet key={`${h.office}-${i}`} title={h.office} id={`office-${i}`}>
        {links.length ? <ul className="links">{links.map((l) => <li key={l.href}><a href={l.href}>{l.label}</a></li>)}</ul> : <p className="quiet">This office has no pages here yet.</p>}
      </Sheet>
    })}
    <Akrogon />
  </Members>
}
