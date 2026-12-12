import type { ReactNode } from 'react'
import { WithLodge } from './Arrive'
import { Liquid } from './Liquid'
import { BarItems, Sections } from './Menu'
import { LiveNotices } from './LiveNotices'
import { Presence } from './Presence'
import { Scope } from './Scope'
import { MoreMenu } from './MoreMenu'
import { Toasts } from './Toasts'
import { joinNames } from '../../modules/offices/menu'
import type { Online } from '../../modules/presence/names'
import type { ShellView } from '../../modules/offices/shell'
import { SignOutForm } from '../sign-in/forms'

// The frame of the members' area: the floating menu at the side on a wide screen, a bar at the foot on a phone. The layout of the (members) group draws it
// once, so the menu stays mounted while the page area changes (#174); the not-found page draws it too. It draws what it is given (shellView) and has no
// authority of its own. The same menu is drawn twice, one for each width, and CSS shows one: the hidden one is not read out and cannot be tabbed to.
// Everything is plain HTML and works without JavaScript: a menu link is a real link (Menu.tsx: Next's Link, which moves between pages without a full load
// when script runs, and does not prefetch: every page is made for the person on each request). The page names itself and its tab title with PageHeading.
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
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

// The frame of every members' page: lodge name, menu, who is signed in and the online line.
export function Shell({ view, scope, online, children }: { view: ShellView; scope: 'lodge' | 'both' | 'chapter'; online?: Online[] | null; children: ReactNode }) {
  const lodge = view.lodge ?? 'Akrogon'
  const bar = view.menu.links.slice(0, 4) // Home and the first links this person has; the rest are under "More"
  return <WithLodge name={lodge}>
    <a className="skip" href="#main">Skip to the page</a>
    <Liquid />
    <div className="app">
      <div className="side glass">
        <p className="lodge">{lodge}</p>
        {view.person && view.who === 'both' && <Scope scope={scope} />}
        {view.menu.links.length > 0 && <nav className="wide" aria-label="Main"><Sections groups={view.menu.groups} id="m" unread={view.unread} /></nav>}
        <Who view={view} />
        <nav className="narrow" aria-label="Main">
          <ul className="bar">
            <BarItems links={bar} all={view.menu.links.map((l) => l.href)} unread={view.unread} />
            {!view.person && !view.pilot ? <li><a href="/sign-in"><Icon d="M5 12h12M13 7l5 5-5 5" />Sign in</a></li> : <li><MoreMenu>
              <summary><Icon d="M5 12h.01M12 12h.01M19 12h.01" />More</summary>
              <div className="more-box sheet">
                {view.menu.links.length > 0 && <nav aria-label="Everything"><Sections groups={view.menu.groups} id="n" unread={view.unread} /></nav>}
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
        {online && <Presence initial={online} />}
        <Toasts />
        {view.person && <LiveNotices />}
        <footer className="quiet">Akrogon, the Digital Cornerstone of the Lodge. Help: <a href="mailto:support@akrogon.org">support@akrogon.org</a></footer>
      </main>
    </div>
  </WithLodge>
}
