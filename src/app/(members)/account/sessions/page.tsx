import { stale } from '../../handovers/SignInAgain'
import { currentPerson } from '../../../../modules/auth/session'
import { listOwnSessions } from '../../../../modules/auth/sessions'
import { Confirm, Field, Notice, PageHeading, SignedOut } from '../../../_ui/parts'
import { ActionForm } from '../../../_ui/ActionForm'
import { listOwnPasskeys } from '../../../../modules/auth/passkeys'
import { appearsOffline } from '../../../../modules/presence/service'
import { removePasskeyAction, renamePasskeyAction } from '../actions'
import { AddPasskey } from '../passkeys'
import { AppearForm, EndOneForm, EndOthersForm, SessionAnswers } from '../forms'
import { lodgeZone } from '../../../../modules/lodge/zone'
import { dateTimeIn } from '../../../../platform/zone'

export const dynamic = 'force-dynamic'
const TITLE = 'Where you are signed in'

// A list, not a table, so that it fits at 320 px. Nothing about a browser is stored, so none is shown: the two times and "this browser" are what tell them apart.
// This browser is always in the list and has no button: signing out of it is the Sign out button of the menu.
/**
 * The signed-in person's own sessions (`/account/sessions`): one row per browser, this one marked, and the buttons to end the others.
 * Permission: signed in (currentPerson); the list is the person's own only (listOwnSessions). Nothing about a browser is shown beyond the two times.
 */
export default async function Sessions() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <><PageHeading title={TITLE} /><SignedOut /></>
  const sessions = await listOwnSessions().catch(() => null)
  if (!sessions) return <><PageHeading title={TITLE} /><Notice tone="warn" label="Not available now.">This list cannot be shown at the moment. Try again later.</Notice></>
  const passkeys = await listOwnPasskeys().catch(() => null)
  const offline = await appearsOffline().catch(() => false)
  const zone = await lodgeZone()
  const time = (value: Date) => dateTimeIn(value, zone)
  const others = sessions.filter((s) => !s.current)
  return <>
    <PageHeading title={TITLE} lead={<>Each one is a browser where <strong>{person.email}</strong> is signed in. Sign out of any you do not know.</>} />
    <section className="sheet" aria-labelledby="open">
      <h2 id="open">Browsers signed in</h2>
      <SessionAnswers>
      <ul className="rows">{[...sessions].sort((a, b) => Number(b.current) - Number(a.current)).map((s) => <li key={s.id} className="wrap">
        <span>
          <b>{s.current ? 'This browser' : 'Another device or browser'}</b>
          {s.current && <> <span className="state ok">You are here</span></>}
          <span className="quiet">Started {time(s.startedAt)}</span>
          <span className="quiet">Last used {time(s.lastUsedAt)}</span>
        </span>
        {!s.current && <EndOneForm id={s.id} label={`last used ${time(s.lastUsedAt)}`} />}
      </li>)}</ul>
      {others.length > 0 ? <Confirm summary={`Sign out of the other ${others.length === 1 ? 'browser' : `${others.length} browsers`}`}>
        <p>This signs out every other browser where you are signed in. You stay signed in here, and each of them must ask for a new code to get back in.</p>
        <EndOthersForm />
      </Confirm> : <p className="quiet">No other browser is signed in.</p>}
      <h2 id="presence">Who is online</h2>
      <p>{offline ? <><b>You appear offline.</b> Other people do not see you in the list of who is online.</> : <>By default the people who hold an office see you in the list of who is online, by your office and never by your email address.</>}</p>
      <AppearForm offline={offline} />
    </SessionAnswers>
    </section>
    {passkeys && <section className="sheet" aria-labelledby="passkeys">
      <h2 id="passkeys">Passkeys</h2>
      <p>A passkey lets you sign in with the screen lock, fingerprint or face of a device, instead of an emailed code. It opens your sign-in only: it gives no access to the lodge’s records, and your offices stay as they are. The emailed code still works if a passkey is lost.</p>
      {passkeys.length > 0 ? <ul className="rows">{passkeys.map((k) => <li key={k.id} className="wrap">
        <span>
          <b>{k.name}</b>
          <span className="quiet">Added {time(k.createdAt)}</span>
          <span className="quiet">{k.lastUsedAt ? `Last used ${time(k.lastUsedAt)}` : 'Not used yet'}</span>
        </span>
        <ActionForm action={renamePasskeyAction} label={`Rename ${k.name}`} working="Saving…" tone="plain" asleep={false}>
          <input type="hidden" name="id" value={k.id} />
          <Field label={`New name for ${k.name}`}><input name="name" maxLength={60} required defaultValue={k.name} /></Field>
        </ActionForm>
        <ActionForm action={removePasskeyAction} label={`Remove ${k.name}`} working="Removing…" tone="danger" asleep={false}><input type="hidden" name="id" value={k.id} /></ActionForm>
      </li>)}</ul> : <p className="quiet">You have no passkey yet.</p>}
      <h3>Add a passkey</h3>
      {stale(person) && <p>You need to have signed in with a code in the last 15 minutes.</p>}
      <AddPasskey />
    </section>}
  </>
}
