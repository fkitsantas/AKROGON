// The root layout of every page. It writes the look and the colours of the bodies on <html> for each request, and draws the chequered floor.
// It reads display settings only; no record of a person is shown here.
import type { ReactNode } from 'react'
import { connection } from 'next/server'
import { currentLook } from '../modules/lodge/service'
import { colours } from '../modules/offices/colour'
import './_ui/ui.css'

// No title here: a page that sets none of its own would get this one, and the setup screens set theirs with a title element.
// The floor is the chequered pavement that the glass bends light from (ui.css). It carries no meaning, so it is hidden from readers.
// The look (Full colour or Original, chosen on the settings page) is on the html element, so it is right in the first HTML and nothing flashes.
// The colours of the bodies (data-who, and for a person of both data-join and data-scope) are written the same way, so nothing flashes, and a lodge-only installation's pages always say lodge: nothing there sets the chapter's red.
// A page is made for each request, so a build with no database never fixes the look in a page; where the database cannot be read the look is Full colour.
export const metadata = { robots: { index: false } }
export default async function Layout({ children }: { children: ReactNode }) {
  await connection()
  const [look, { who, join, scope }] = await Promise.all([currentLook(), colours()])
  return <html lang="en-GB" data-look={look} data-who={who} data-join={join ?? undefined} data-scope={scope ?? undefined}><body><div className="floor" aria-hidden="true" />{children}</body></html>
}
