import { shellView } from '../modules/offices/shell'
import { Members } from './_ui/Members'
import { Solo } from './_ui/Solo'
import { LinkButton, PageHeading } from './_ui/parts'

// Next's own 404 page has styles written into it. This one is in the same look, and says nothing about why the page is not there:
// a closed setup, a missing address and a refused one all look the same to a stranger. A signed-in person keeps the menu, so they are not lost.
export default async function NotFound() {
  const signedIn = !!(await shellView().catch(() => null))?.person
  const rest = <>
    <p>There is nothing at this address. Check the address, or go back to the start.</p>
    <div className="acts"><LinkButton href={signedIn ? '/home' : '/'}>{signedIn ? 'Go to Home' : 'Go to the start page'}</LinkButton></div>
  </>
  return signedIn
    ? <Members title="Page not found"><PageHeading title="Page not found" />{rest}</Members>
    : <Solo title="Page not found"><h1>Page not found</h1>{rest}</Solo>
}
