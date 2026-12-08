import { lodgeName } from '../modules/lodge/identity'
import { pilotPermitted } from '../modules/offices/guard'
import { Solo } from './_ui/Solo'
import { LinkButton } from './_ui/parts'

export const dynamic = 'force-dynamic'

// The first page a lodge's people see: its own name and the way in. The hosting checks are mentioned only to someone who holds the pilot secret.
// lodgeName() answers null when there is no name yet or the table is not there, so this page never fails.
export default async function Start() {
  const name = (await lodgeName()) ?? 'Akrogon'
  const checks = await pilotPermitted().catch(() => false)
  return <Solo title={name}>
    <h1>{name}</h1>
    <p>Sign in to the lodge&rsquo;s members&rsquo; area.</p>
    <div className="acts"><LinkButton href="/sign-in">Sign in</LinkButton>{checks && <a href="/pilot">Open the hosting checks</a>}</div>
  </Solo>
}
