'use client'
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'

// A window over the page, from the native <dialog>: the page behind is inert, Tab stays inside, Escape closes it, and the focus goes back to the opener.
// The opener is a link to ?dialog=ID, so without JavaScript the page is drawn with the dialog open (the page passes `open` when searchParams.dialog
// is this id), the form inside is a plain form, and Close is a form with method="dialog", which closes it with no script. A tap outside does nothing:
// it must not throw work away. Focus goes to the element marked data-first (the first box), else to "Close". For a pure confirmation mark Cancel data-first.
// `href` is the opener's address for browsers without script: give the page's own address with its other parameters and dialog=ID.
// `done`: set it true when what the window was for has succeeded (the action's state) and it closes, with the focus on the opener.
// `bare`: draw no opener, for a window that another control (a link in a menu to ?dialog=ID) opens.
// `short`: what is drawn on the button when the name is long (a list of "Assign"); `opener` stays its accessible name.
// `primary`: the opener is the page's main button ("Update to 0.7"), drawn as one, else as a plain button. Inside, an ActionForm with `closes` closes the window
// when its action succeeds and the focus goes back to the opener.
export function Dialog({ id, title, opener, open, href, done, primary, short, bare, children }: { id: string; bare?: boolean; title: string; opener: string; short?: string; open?: boolean; href?: string; done?: boolean; primary?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const from = useRef<HTMLElement>(null)
  const js = useSyncExternalStore(() => () => {}, () => true, () => false) // a button with script (it opens the window), a link without (it asks the server to draw it open)
  const show = () => {
    const el = ref.current
    if (!el) return
    if (el.open) el.close() // drawn open for a browser without script: now make it a real modal
    el.showModal()
    el.querySelector<HTMLElement>('[data-first]')?.focus()
  }
  const forget = () => { // a reload must not open it again; and the focus goes to the opener even when the page was opened with the window already there
    const url = new URL(location.href)
    if (url.searchParams.has('dialog')) { url.searchParams.delete('dialog'); history.replaceState(null, '', url) }
    from.current?.focus()
  }
  useEffect(() => { if (open) show() }, [open])
  useEffect(() => { if (done) ref.current?.close() }, [done])
  return <>
    {!bare && (js
      ? <button ref={from as React.RefObject<HTMLButtonElement>} type="button" className={primary ? undefined : 'plain'} aria-haspopup="dialog" onClick={show}>{short ? <><span aria-hidden="true">{short}</span><span className="sr">{opener}</span></> : opener}</button>
      : <a ref={from as React.RefObject<HTMLAnchorElement>} className={primary ? 'btn' : 'btn plain'} href={href ?? `?dialog=${id}`} aria-haspopup="dialog">{short ? <><span aria-hidden="true">{short}</span><span className="sr">{opener}</span></> : opener}</a>)}
    <dialog ref={ref} id={id} className="dlg" aria-labelledby={`${id}-t`} open={open} onClose={forget}>
      <div className="top"><h2 id={`${id}-t`}>{title}</h2><form method="dialog"><button className="plain">Close</button></form></div>
      {children}
    </dialog>
  </>
}
