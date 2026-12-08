import { Solo } from './_ui/Solo'

// Next's own 404 page has styles written into it. This one is in the same look, and says nothing about why the page is not there:
// a closed setup, a missing address and a refused one all look the same to a stranger.
export default function NotFound() {
  return <Solo title="Page not found">
    <h1>Page not found</h1>
    <p>There is nothing at this address.</p>
  </Solo>
}
