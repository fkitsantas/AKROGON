'use client'
import { useEffect, useRef, type ReactNode } from 'react'

// A window over the page, from the native <dialog>: the page behind is inert, Tab stays inside, Escape closes it, and the browser gives the focus back
// to the opener. The opener is a link to ?dialog=ID, so without JavaScript the page is drawn with the dialog open (the page passes `open` when
// searchParams.dialog is this id) and the form inside works as a plain form. A tap outside does nothing: it must not throw work away.
// Focus goes to the element marked data-first (the first box), else to "Close". For a pure confirmation mark the Cancel button data-first.
// `href` is the opener's address for browsers without script: give the page's own address with its other parameters and dialog=ID.
export function Dialog({ id, title, opener, open, href, children }: { id: string; title: string; opener: string; open?: boolean; href?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const show = () => {
    const el = ref.current
    if (!el) return
    if (el.open) el.close() // drawn open for a browser without script: now make it a real modal
    el.showModal()
    el.querySelector<HTMLElement>('[data-first]')?.focus()
  }
  const forget = () => { const url = new URL(location.href); if (url.searchParams.has('dialog')) { url.searchParams.delete('dialog'); history.replaceState(null, '', url) } } // a reload must not open it again
  useEffect(() => { if (open) show() }, [open])
  return <>
    <a className="btn plain" href={href ?? `?dialog=${id}`} aria-haspopup="dialog" onClick={(e) => { e.preventDefault(); show() }}>{opener}</a>
    <dialog ref={ref} id={id} className="dlg" aria-labelledby={`${id}-t`} open={open} onClose={forget}>
      <div className="top"><h2 id={`${id}-t`}>{title}</h2><button type="button" className="plain" onClick={() => ref.current?.close()}>Close</button></div>
      {children}
    </dialog>
  </>
}
