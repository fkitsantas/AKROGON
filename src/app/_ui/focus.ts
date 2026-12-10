// After an action works the page is drawn again, and the control that had the focus can be gone (a task that left the list, a button in a window that
// closed). The browser then puts the focus on the body and a keyboard or screen reader user starts again from the top. This is the one place that stops that:
// for two and a half seconds it watches, and the moment the focus is lost it goes to the first of `next` that exists, else to the heading of the page.
// `next`: element ids or functions that find an element now (a function is asked each time, because the page is new). Client only.
export function keepFocus(...next: Array<string | (() => HTMLElement | null | undefined)>) {
  watchFocus(2500, next)
}
// The same, from the moment a form is sent (the answer can take seconds, and the form may be gone when it comes): the watch is longer.
export function watchFocus(ms: number, next: Array<string | (() => HTMLElement | null | undefined)> = []) {
  const until = Date.now() + ms
  const lost = () => { const active = document.activeElement; return !active || active === document.body || !active.isConnected }
  const timer = setInterval(() => {
    if (Date.now() > until) return clearInterval(timer)
    if (!lost()) return
    const target = next.map((n) => (typeof n === 'string' ? document.getElementById(n) : n())).find(Boolean) ?? document.querySelector<HTMLElement>('#main h1') ?? document.getElementById('main')
    if (!target) return
    if (!target.matches('a,button,input,select,textarea,summary,[tabindex]')) target.tabIndex = -1
    target.focus()
    clearInterval(timer)
  }, 60)
}

// Set on the page's root element when the person moves to another page without a full load (Liquid sets it on a menu click, Back and Forward); Arrive reads and clears it.
export const MOVED = 'data-moved'
