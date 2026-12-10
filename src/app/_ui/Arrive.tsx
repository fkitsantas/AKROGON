'use client'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { MOVED } from './focus'

// The members' layout keeps the menu, so the page names itself. Drawn by PageHeading (and by Home, which has its own h1): the tab's title ("Offices - Quoinstone Lodge",
// with the lodge's name from the Shell) and the focus after a move. After a move inside the members' area (a menu click, or the browser's Back and Forward) the new
// page's heading takes the focus, so a keyboard or screen reader user starts at the top of the new page, not on a link of the menu that is still there.
// A page drawn again after an action is not a move: the mark is not set, and this is not drawn again.
const Lodge = createContext('Akrogon')
/** Gives `Arrive` the lodge's name for the tab title. Drawn by the members' layout; no permission involved. */
export function WithLodge({ name, children }: { name: string; children: ReactNode }) {
  return <Lodge value={name}>{children}</Lodge>
}

/** Moves the focus to the page heading after an in-area move, and sets the tab title to "<title> - <lodge>". Client only. */
export function Arrive({ title }: { title: string }) {
  const lodge = useContext(Lodge)
  useEffect(() => {
    const root = document.documentElement
    if (!root.hasAttribute(MOVED)) return
    root.removeAttribute(MOVED)
    const h1 = document.querySelector<HTMLElement>('#main h1')
    if (!h1) return
    h1.tabIndex = -1
    h1.focus({ preventScroll: true })
  }, [])
  return <title>{`${title} - ${lodge}`}</title>
}
