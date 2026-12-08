import type { ReactNode } from 'react'
import './_ui/ui.css'

// No title here: a page that sets none of its own would get this one, and the setup screens set theirs with a title element.
// The floor is the chequered pavement that the glass bends light from (ui.css). It carries no meaning, so it is hidden from readers.
export const metadata = { robots: { index: false } }
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en-GB"><body><div className="floor" aria-hidden="true" />{children}</body></html>
}
