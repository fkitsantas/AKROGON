'use client'
import { useFormStatus } from 'react-dom'
import { ASLEEP, useSlow } from '../slow'

// The button of a form that does something that takes a moment: its own label changes ("Saving…"), a spinner shows, it stays focusable
// (aria-disabled, not disabled), a second press is ignored, and what it is doing is said in a status that exists before the text. After a few
// seconds the status adds that the website may have been asleep. Use it inside a <form action={...}>; with no JavaScript it is a plain button.
export function ActionButton({ children, working = 'Working…', className }: { children: React.ReactNode; working?: string; className?: string }) {
  const { pending } = useFormStatus()
  const slow = useSlow(pending)
  const classes = [className, pending && 'working'].filter(Boolean).join(' ') || undefined
  return <>
    <button className={classes} aria-disabled={pending || undefined} onClick={(e) => { if (pending) e.preventDefault() }}>{pending ? working : children}</button>
    <span className="sr" role="status">{pending ? working : ''}</span>
    <span className="sr" role="status">{pending && slow ? ASLEEP : ''}</span>
  </>
}
