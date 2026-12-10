'use client'
import NextLink from 'next/link'
import { usePathname } from 'next/navigation'
import { useLayoutEffect, useRef } from 'react'
import { currentItem } from './current'
import type { Group, Link } from '../../modules/offices/menu'

// The links of the members' menu. The Shell is a layout, so it stays mounted while the page changes; these parts read the address (usePathname, right in
// the first HTML too) and mark the current item, so a page does not name itself to the menu. They draw what they are given and decide nothing about access.
// A link is a real link, so without script it is a plain page load; with script it is a move that keeps the menu.
function useCurrent(all: readonly string[]) {
  const path = usePathname()
  return { path, current: currentItem(path, all) }
}

const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>

function Item({ link, current, path }: { link: Link; current: string; path: string }) {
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
  return <li><NextLink ref={ref} href={link.href} prefetch={false} aria-current={here ? 'page' : undefined}><Icon d={link.icon} />{link.label}</NextLink></li>
}

/** The grouped list; `id` keeps the ids of the group names apart, for the narrow and the wide menu. */
export function Sections({ groups, id }: { groups: Group[]; id: string }) {
  const { path, current } = useCurrent(groups.flatMap((g) => g.links.map((l) => l.href)))
  return <ul>{groups.map((g, i) => g.name === null
    ? g.links.map((l) => <Item key={l.href} link={l} current={current} path={path} />)
    : <li key={g.name} className="group"><p id={`${id}-${i}`}>{g.name}</p><ul aria-labelledby={`${id}-${i}`}>{g.links.map((l) => <Item key={l.href} link={l} current={current} path={path} />)}</ul></li>)}</ul>
}

/** The first links, for the bar at the foot of a phone. `all` is every address in the menu, so a page under an item under "More" is still found. */
export function BarItems({ links, all }: { links: Link[]; all: string[] }) {
  const { path, current } = useCurrent(all)
  return <>{links.map((l) => <Item key={l.href} link={l} current={current} path={path} />)}</>
}
