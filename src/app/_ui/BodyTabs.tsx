import type { Body } from '../../modules/offices/permissions'
import { hrefIn } from './body'

const WORDS: Record<Body, string> = { lodge: 'Lodge', chapter: 'Chapter' }
// The switch between the bodies a person belongs to, shown only to a person of more than one. Display only: every service checks again.
export function BodyTabs({ bodies, body, path, label }: { bodies: Body[]; body: Body; path: string; label: string }) {
  if (bodies.length < 2) return null
  return <nav className="sheet" aria-label={label}>{bodies.map((b) => <a key={b} className={b === body ? 'btn' : 'btn plain'} href={hrefIn(path, b)} aria-current={b === body ? 'page' : undefined}>{WORDS[b]}</a>)}</nav>
}
