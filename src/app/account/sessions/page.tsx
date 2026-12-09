import { currentPerson } from '../../../modules/auth/session'
import { appearsOffline, listOwnSessions } from '../../../modules/auth/sessions'
import { Members } from '../../_ui/Members'
import { Confirm, Notice, PageHeading, SignedOut } from '../../_ui/parts'
import { ActionForm } from '../../_ui/ActionForm'
import { presenceAction } from '../actions'
import { EndOneForm, EndOthersForm, SessionAnswers } from '../forms'
import { lodgeZone } from '../../../modules/lodge/zone'
import { dateTimeIn } from '../../../platform/zone'

export const dynamic = 'force-dynamic'
const TITLE = 'Your sessions'

// A list, not a table, so that it fits at 320 px. Nothing about a browser is stored, so none is shown: the two times and "this browser" are what tell them apart.
// This browser is always in the list and has no button: signing out of it is the Sign out button of the menu.
export default async function Sessions() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/account/sessions"><PageHeading title={TITLE} /><SignedOut /></Members>
  const sessions = await listOwnSessions().catch(() => null)
  if (!sessions) return <Members title={TITLE} current="/account/sessions"><PageHeading title={TITLE} /><Notice tone="warn" label="Not available now.">The sessions cannot be shown at the moment. Try again later.</Notice></Members>
  const offline = await appearsOffline().catch(() => false)
  const zone = await lodgeZone()
  const time = (value: Date) => dateTimeIn(value, zone)
  const others = sessions.filter((s) => !s.current)
  return <Members title={TITLE} current="/account/sessions">
    <PageHeading title={TITLE} lead={<>Each one is a browser where <strong>{person.email}</strong> is signed in. End any you do not know.</>} />
    <section className="sheet" aria-labelledby="open">
      <h2 id="open">Open sessions</h2>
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
      </Confirm> : <p className="quiet">No other session is open.</p>}
    </SessionAnswers>
    </section>
    <section className="sheet" aria-labelledby="online">
      <h2 id="online">Who is online</h2>
      <p>{offline ? <>You <b>appear offline</b>: nobody else sees you in the list of who is online.</> : <>You <b>appear online</b>: other people who are signed in see the offices you hold, never your address, while a page of yours is open.</>}</p>
      <ActionForm action={presenceAction} label={offline ? 'Appear online' : 'Appear offline'} working="Saving…" tone="plain" asleep={false}><input type="hidden" name="offline" value={offline ? '0' : '1'} /></ActionForm>
    </section>
  </Members>
}
