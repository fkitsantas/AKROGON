'use client'
import { useCallback, useEffect, useState, type PointerEvent } from 'react'
import { say } from './say'
import { TOAST_EVENT, type ToastInput } from './toast'

const LIFE_MS = 10_000 // success may leave by itself, but not sooner than this (WCAG 2.2.1), never while hovered or focused, never while the tab is hidden
let seq = 0
type Item = ToastInput & { id: number }

function Message({ item, remove }: { item: Item; remove: (id: number) => void }) {
  const { id } = item
  const close = useCallback(() => remove(id), [remove, id]) // stable, so adding or removing another message does not restart this one's time
  const [held, setHeld] = useState(false)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const on = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  useEffect(() => {
    if (held || hidden) return
    const timer = setTimeout(close, LIFE_MS)
    return () => clearTimeout(timer)
  }, [held, hidden, close])
  return <li className="toast" onPointerEnter={mouse(setHeld, true)} onPointerLeave={mouse(setHeld, false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <span>{item.text}</span>
    {item.undo && <button type="button" className="link" onClick={() => { item.undo?.run(); close() }}>{item.undo.label}</button>}
    <button type="button" className="link" onClick={close}>Dismiss<span className="sr">: {item.text.slice(0, 30)}</span></button>
  </li>
}

// Only a mouse holds a message by hovering: a tap leaves no pointer to leave.
const mouse = (set: (held: boolean) => void, held: boolean) => (e: PointerEvent) => { if (e.pointerType === 'mouse') set(held) }

// The place the messages appear: above the phone's bar, in the flow on a short screen. At most three; the oldest goes first. Each is said once, in the page's live region.
export function Toasts() {
  const [items, setItems] = useState<Item[]>([])
  useEffect(() => {
    const on = (event: Event) => {
      const input = (event as CustomEvent<ToastInput>).detail
      setItems((list) => [...list.slice(-2), { ...input, id: ++seq }])
      say(input.text)
    }
    window.addEventListener(TOAST_EVENT, on)
    return () => window.removeEventListener(TOAST_EVENT, on)
  }, [])
  const remove = useCallback((id: number) => setItems((list) => list.filter((x) => x.id !== id)), [])
  return <ul className="toasts" aria-label="Messages">{items.map((item) => <Message key={item.id} item={item} remove={remove} />)}</ul>
}
