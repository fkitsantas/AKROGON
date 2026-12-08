import { Solo } from './_ui/Solo'
import { LinkButton } from './_ui/parts'

export default function Start() {
  return <Solo title="Akrogon pilot">
    <h1>Akrogon pilot</h1>
    <p>This is a hosting test, not the finished software.</p>
    <div className="acts"><LinkButton href="/sign-in">Sign in</LinkButton><a href="/pilot">Open the checks</a></div>
  </Solo>
}
