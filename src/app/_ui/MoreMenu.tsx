'use client'
import { useRef, type ReactNode } from 'react'

// The "More" fold of the phone's bar: a native details, closed by Escape (the focus goes back to its summary) and when the focus leaves it.
// The children are the summary and the box. Without script it is a plain details.
export function MoreMenu({ children, className = 'more' }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLDetailsElement>(null)
  return <details ref={box} className={className}
    onKeyDown={(e) => { if (e.key === 'Escape' && box.current?.open) { box.current.open = false; box.current.querySelector('summary')?.focus() } }}
    onBlur={(e) => { if (box.current?.open && !(e.relatedTarget instanceof Node && box.current.contains(e.relatedTarget))) box.current.open = false }}>
    {children}
  </details>
}
