'use client'
import NextLink from 'next/link'
import { usePathname } from 'next/navigation'
import { useLayoutEffect, useRef, useState } from 'react'
import { currentItem } from './current'
import { UNREAD_EVENT } from './unread'
import type { Group, Link } from '../../modules/offices/menu'

// The links of the members' menu. The Shell is a layout, so it stays mounted while the page changes; these parts read the address (usePathname, right in
// the first HTML too) and mark the current item, so a page does not name itself to the menu. They draw what they are given and decide nothing about access.
// A link is a real link, so without script it is a plain page load; with script it is a move that keeps the menu.
function useCurrent(all: readonly string[]) {
  const path = usePathname()
  return { path, current: currentItem(path, all) }
}

const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>

// The count on the Notices link: drawn by the server, then moved by LiveNotices. The link's name carries it ("Notices, 3 unread"); the visible number is hidden from
// a screen reader and the hidden text is not a live region, so a change is not announced twice (the new notice itself is said in #said). 0 shows nothing.
function Count({ initial }: { initial: number }) {
  const [n, setN] = useState(initial)
  useLayoutEffect(() => {
    const on = (e: Event) => setN((e as CustomEvent<number>).detail)
    window.addEventListener(UNREAD_EVENT, on)
    return () => window.removeEventListener(UNREAD_EVENT, on)
  }, [])
  return n > 0 ? <><span className="count" aria-hidden="true">{n > 99 ? '99+' : n}</span><span className="sr">, {n} unread</span></> : null
}

function Item({ link, current, path, unread }: { link: Link; current: string; path: string; unread: number }) {
  const here = link.href === current
  const ref = useRef<HTMLAnchorElement>(null)
  // Liquid marks a clicked link at once, behind React's back, so the drop starts flying; after the move (and when the browser brings the page back from its cache)
  // the mark is made to match the address again.
  useLayoutEffect(() => {
    const sync = () => { if (here) ref.current?.setAttribute('aria-current', 'page'); else ref.current?.removeAttribute('aria-current') }
    const back = (e: PageTransitionEvent) => { if (e.persisted) sync() }
    sync()
    window.addEventListener('pageshow', back)
    return () => window.removeEventListener('pageshow', back)
  }, [here, path])
  return <li><NextLink ref={ref} href={link.href} prefetch={false} aria-current={here ? 'page' : undefined}><Icon d={link.icon} />{link.label}{link.href === '/notices' && <Count key={unread} initial={unread} />}</NextLink></li>
}

/** The grouped list; `id` keeps the ids of the group names apart, for the narrow and the wide menu. */
export function Sections({ groups, id, unread }: { groups: Group[]; id: string; unread: number }) {
  const { path, current } = useCurrent(groups.flatMap((g) => g.links.map((l) => l.href)))
  return <ul>{groups.map((g, i) => g.name === null
    ? g.links.map((l) => <Item key={l.href} link={l} current={current} path={path} unread={unread} />)
    : <li key={g.name} className="group"><p id={`${id}-${i}`}>{g.name}</p><ul aria-labelledby={`${id}-${i}`}>{g.links.map((l) => <Item key={l.href} link={l} current={current} path={path} unread={unread} />)}</ul></li>)}</ul>
}

/** The first links, for the bar at the foot of a phone. `all` is every address in the menu, so a page under an item under "More" is still found. */
export function BarItems({ links, all, unread }: { links: Link[]; all: string[]; unread: number }) {
  const { path, current } = useCurrent(all)
  return <>{links.map((l) => <Item key={l.href} link={l} current={current} path={path} unread={unread} />)}</>
}
