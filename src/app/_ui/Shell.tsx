import NextLink from 'next/link'
import type { ReactNode } from 'react'
import { Liquid } from './Liquid'
import { Presence } from './Presence'
import { MoreMenu } from './MoreMenu'
import { Toasts } from './Toasts'
import { joinNames, type Group, type Link } from '../../modules/offices/menu'
import type { ShellView } from '../../modules/offices/shell'
import { SignOutForm } from '../sign-in/forms'

// The frame of the members' area: the floating menu at the side on a wide screen, a bar at the foot on a phone. It draws what it is given
// (shellView) and has no authority of its own. The same menu is drawn twice, one for each width, and CSS shows one: the hidden one is not read
// out and cannot be tabbed to. Everything is plain HTML and works without JavaScript: a menu link is a real link (Next's Link, which moves between pages without a full load when script runs, and does not prefetch: every page is made for the person on each request).
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
const Item = ({ link, current }: { link: Link; current?: string }) =>
  <li><NextLink href={link.href} prefetch={false} aria-current={link.href === current ? 'page' : undefined}><Icon d={link.icon} />{link.label}</NextLink></li>

function Sections({ groups, current, id }: { groups: Group[]; current?: string; id: string }) {
  return <ul>{groups.map((g, i) => g.name === null
    ? g.links.map((l) => <Item key={l.href} link={l} current={current} />)
    : <li key={g.name} className="group"><p id={`${id}-${i}`}>{g.name}</p><ul aria-labelledby={`${id}-${i}`}>{g.links.map((l) => <Item key={l.href} link={l} current={current} />)}</ul></li>)}</ul>
}

function Who({ view }: { view: ShellView }) {
  const { person } = view
  return <div className="who">
    {person ? <>
      <p><b title={person.email}>{person.email}</b><span className="quiet">{person.offices.length ? joinNames(person.offices) : 'No office yet'}</span></p>
      <SignOutForm plain />
    </> : view.pilot ? <p className="quiet">Using the pilot secret: nobody holds the Administrator office yet.</p>
      : <p><a href="/sign-in">Sign in</a></p>}
  </div>
}

// Lodge, Both, Chapter: for a person who belongs to both, to look at one body at a time. A plain form that sets a cookie (api/scope) and comes back to this page.
function Scope({ scope, current }: { scope: 'lodge' | 'both' | 'chapter'; current?: string }) {
  return <form className="scope" method="post" action="/api/scope" aria-label="Which body to show">
    <input type="hidden" name="back" value={current ?? '/home'} />
    {(['lodge', 'both', 'chapter'] as const).map((s) => <button key={s} type="submit" name="scope" value={s} aria-pressed={s === scope}>{s === 'both' ? 'Both' : s === 'lodge' ? 'Lodge' : 'Chapter'}</button>)}
  </form>
}

/**
 * The frame of every members' page. `view` is what shellView() allowed for this person (the menu is display only); `scope` is the Lodge/Both/Chapter
 * display choice; `current` is the page's address, for the menu; `title` is the tab title. Draws the two live regions, the toasts and, when signed in, who is online.
 */
export function Shell({ view, scope, current: asked, title, children }: { view: ShellView; scope: 'lodge' | 'both' | 'chapter'; current?: string; title: string; children: ReactNode }) {
  // A page under an item names itself (/offices/<id>); when the menu has no such item, its parent is current (/offices).
  const current = view.menu.links.some((l) => l.href === asked) ? asked : asked?.replace(/\/[^/]+$/, '')
  const lodge = view.lodge ?? 'Akrogon'
  // Home and the first links this person has, those of the body of this page first when it has links of its own; the rest are under "More"
  const mine = view.menu.groups.find((g) => g.name && g.links.some((l) => l.href === current))
  const bar = (mine ? [...view.menu.links.slice(0, 1), ...mine.links] : view.menu.links).slice(0, 4)
  return <>
    <title>{`${title} - ${lodge}`}</title>
    <a className="skip" href="#main">Skip to the page</a>
    <Liquid />
    <div className="app">
      <div className="side glass">
        <p className="lodge">{lodge}</p>
        {view.person && view.who === 'both' && <Scope scope={scope} current={current} />}
        {view.menu.links.length > 0 && <nav className="wide" aria-label="Main"><Sections groups={view.menu.groups} current={current} id="m" /></nav>}
        <Who view={view} />
        <nav className="narrow" aria-label="Main">
          <ul className="bar">
            {bar.map((l) => <Item key={l.href} link={l} current={current} />)}
            {!view.person && !view.pilot ? <li><a href="/sign-in"><Icon d="M5 12h12M13 7l5 5-5 5" />Sign in</a></li> : <li><MoreMenu>
              <summary><Icon d="M5 12h.01M12 12h.01M19 12h.01" />More</summary>
              <div className="more-box sheet">
                {view.menu.links.length > 0 && <nav aria-label="Everything"><Sections groups={view.menu.groups} current={current} id="n" /></nav>}
                <Who view={view} />
              </div>
            </MoreMenu></li>}
          </ul>
        </nav>
      </div>
      <main className="main" id="main" tabIndex={-1}>
        <div id="said" role="status" aria-live="polite" aria-atomic="true" className="sr" />
        <div id="alerted" role="alert" className="sr" />
        <p className="phone">{lodge}</p>
        {children}
        <Toasts />
        {view.person && <Presence />}
        <footer className="quiet">Akrogon, the Digital Cornerstone of the Lodge. Help: <a href="mailto:support@akrogon.org">support@akrogon.org</a></footer>
      </main>
    </div>
  </>
}
