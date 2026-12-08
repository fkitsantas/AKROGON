import type { ReactNode } from 'react'
import { Liquid } from './Liquid'
import { Toasts } from './Toasts'

// A page without the members' menu: sign-in, maintenance, the start page and the host checks. The same look, one column, the name of Akrogon
// above it. It reads nothing about a person, so a stranger learns nothing from it. `title` is the tab's title; the page gives its own h1.
export function Solo({ title, wide, narrow, children }: { title: string; wide?: boolean; narrow?: boolean; children: ReactNode }) {
  return <>
    <title>{title}</title>
    <a className="skip" href="#main">Skip to the page</a>
    <Liquid />
    <div className={wide ? 'solo wide' : narrow ? 'solo slim' : 'solo'}>
      <p className="mark">Akrogon</p>
      <main className="panel glass" id="main" tabIndex={-1}>
        <div id="said" role="status" aria-live="polite" aria-atomic="true" className="sr" />
        <div id="alerted" role="alert" className="sr" />
        {children}
        <Toasts />
      </main>
    </div>
  </>
}
