import { colours } from '../modules/offices/colour'
import { shellView } from '../modules/offices/shell'
import { Shell } from './_ui/Shell'
import { Solo } from './_ui/Solo'
import { LinkButton, PageHeading } from './_ui/parts'

// Next's own 404 page has styles written into it. This one is in the same look, and says nothing about why the page is not there:
// a closed setup, a missing address and a refused one all look the same to a stranger. A signed-in person keeps the menu, so they are not lost.
/** The 404 page. Permission: none; the menu is shown only to a signed-in person (shellView). */
export default async function NotFound() {
  const [view, { scope }] = await Promise.all([shellView(), colours()])
  const signedIn = !!view.person
  const rest = <>
    <p>There is nothing at this address. Check the address, or go back to the start.</p>
    <div className="acts"><LinkButton href={signedIn ? '/home' : '/'}>{signedIn ? 'Go to Home' : 'Go to the start page'}</LinkButton></div>
  </>
  return signedIn
    ? <Shell view={view} scope={scope ?? 'both'}><PageHeading title="Page not found" />{rest}</Shell>
    : <Solo title="Page not found"><h1>Page not found</h1>{rest}</Solo>
}
