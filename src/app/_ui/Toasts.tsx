'use client'
import { useCallback, useEffect, useState, type PointerEvent } from 'react'
import { say } from './say'
import { TOAST_EVENT, type ToastInput } from './toast'

// A message without Undo may leave by itself, but not sooner than this (WCAG 2.2.1), never while hovered or focused, never while the tab is hidden.
// A message with Undo never leaves by itself: the person may not have reached it yet.
const LIFE_MS = 10_000
let seq = 0
type Item = ToastInput & { id: number; from: Element | null }

function Message({ item, remove }: { item: Item; remove: (item: Item) => void }) {
  const close = useCallback(() => remove(item), [remove, item]) // stable, so adding or removing another message does not restart this one's time
  const [held, setHeld] = useState(false)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const on = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  useEffect(() => {
    if (held || hidden || item.undo) return
    const timer = setTimeout(close, LIFE_MS)
    return () => clearTimeout(timer)
  }, [held, hidden, close, item.undo])
  const name = item.text.slice(0, 30)
  return <li className="toast" onPointerEnter={mouse(setHeld, true)} onPointerLeave={mouse(setHeld, false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <span>{item.text}</span>
    {item.undo && <button type="button" className="link" onClick={() => { item.undo?.run(); close() }}>{item.undo.label}<span className="sr">: {name}</span></button>}
    <button type="button" className="link" onClick={close}>Dismiss<span className="sr">: {name}</span></button>
  </li>
}

// Only a mouse holds a message by hovering: a tap leaves no pointer to leave.
const mouse = (set: (held: boolean) => void, held: boolean) => (e: PointerEvent) => { if (e.pointerType === 'mouse') set(held) }

// The place the messages appear: above the phone's bar, in the flow on a short screen. At most three; the oldest goes first. Each is said once.
// When one closes, the focus goes back to where it was when the message came (if that is still there), else to the page's main part.
export function Toasts() {
  const [items, setItems] = useState<Item[]>([])
  useEffect(() => {
    const on = (event: Event) => {
      const input = (event as CustomEvent<ToastInput>).detail
      const active = document.activeElement
      setItems((list) => [...list.slice(-2), { ...input, id: ++seq, from: active && active !== document.body ? active : null }])
      say(input.undo ? `${input.text} ${input.undo.label} is available.` : input.text)
    }
    window.addEventListener(TOAST_EVENT, on)
    return () => window.removeEventListener(TOAST_EVENT, on)
  }, [])
  const remove = useCallback((item: Item) => {
    const hadFocus = !!document.querySelector('.toasts :focus')
    setItems((list) => list.filter((x) => x.id !== item.id))
    if (hadFocus) (item.from instanceof HTMLElement && item.from.isConnected ? item.from : document.getElementById('main'))?.focus()
  }, [])
  return <ul className="toasts" aria-label="Messages">{items.map((item) => <Message key={item.id} item={item} remove={remove} />)}</ul>
}
