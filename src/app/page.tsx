import { currentPerson } from '../modules/auth/session'
import { lodgeName } from '../modules/lodge/identity'
import { pilotPermitted } from '../modules/offices/guard'
import { Solo } from './_ui/Solo'
import { LinkButton } from './_ui/parts'

export const dynamic = 'force-dynamic'

// The first page a lodge's people see: its own name and the way in. The hosting checks are mentioned only to someone who holds the pilot secret.
// lodgeName() answers null when there is no name yet or the table is not there, so this page never fails.
/** The start page, `/`. Anybody may see it. It shows the lodge's name and, to a signed-in person, only their own address. */
export default async function Start() {
  const name = (await lodgeName()) ?? 'Akrogon'
  const checks = await pilotPermitted().catch(() => false)
  const person = await currentPerson().catch(() => null)
  return <Solo title={name}>
    <h1>{name}</h1>
    <p>{person ? `You are signed in as ${person.email}.` : 'Sign in to the lodge’s members’ area.'}</p>
    <div className="acts">{person ? <LinkButton href="/home">Go to Home</LinkButton> : <LinkButton href="/sign-in">Sign in</LinkButton>}{checks && <a href="/pilot">Open the hosting checks</a>}</div>
  </Solo>
}
