import { currentPerson } from '../../../modules/auth/session'
import { listOwnSessions } from '../../../modules/auth/sessions'
import { EndOneForm, EndOthersForm } from '../forms'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Your sessions' }
const time = (value: Date) => value.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

// A list, not a table, so that it fits at 320 px. Nothing about a browser is stored, so none is shown.
export default async function Sessions() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <main><h1>Your sessions</h1><p><a href="/sign-in">Sign in first</a>, then come back to this page.</p></main>
  const sessions = await listOwnSessions().catch(() => null)
  if (!sessions) return <main><h1>Your sessions</h1><p>The sessions cannot be shown at the moment. Try again later.</p></main>
  return <main>
    <h1>Your sessions</h1>
    <p>Each one is a browser where <strong>{person.email}</strong> is signed in. End any you do not know.</p>
    <ul>{sessions.map((s) => <li key={s.id}>
      <p><strong>{s.current ? 'This browser' : 'Another browser'}</strong><br />Started {time(s.startedAt)}<br />Last used {time(s.lastUsedAt)}</p>
      {!s.current && <EndOneForm id={s.id} />}
    </li>)}</ul>
    {sessions.some((s) => !s.current) ? <EndOthersForm /> : <p>No other session is open.</p>}
    <p><a href="/sign-in">Sign in page</a>, where you can sign out of this browser.</p>
  </main>
}
