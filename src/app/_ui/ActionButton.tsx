'use client'
import { useFormStatus } from 'react-dom'
import { ASLEEP, useSlow } from '../slow'

// The button of a form that does something that takes a moment: its own label changes ("Saving…"), a spinner shows, it stays focusable
// (aria-disabled, not disabled), a second press is ignored, and what it is doing is said in a status that exists before the text. After a few
// seconds the status adds that the website may have been asleep. Use it inside a <form action={...}>; with no JavaScript it is a plain button.
// `asleep`: after a few seconds the status also says the website may have been asleep. True is right for a form that wakes the site (sign-in, a save);
// `name` and `value`: the button sends them, and only the button that was pressed shows its working label (a form with two buttons).
// give false for work that is not waking anything (a backup, an update), where that sentence would be wrong.
export function ActionButton({ children, working = 'Working…', className, asleep = true, name, value }: { children: React.ReactNode; working?: string; className?: string; asleep?: boolean; name?: string; value?: string }) {
  const status = useFormStatus()
  const pending = status.pending && (!name || (status as { data?: FormData | null }).data?.get(name) === value)
  const slow = useSlow(pending)
  const classes = [className, pending && 'working'].filter(Boolean).join(' ') || undefined
  return <>
    <button name={name} value={value} className={classes} aria-disabled={pending || undefined} onClick={(e) => { if (pending) e.preventDefault() }}>{pending ? working : children}</button>
    <span className="sr" role="status">{pending ? working : ''}</span>
    <span className="sr" role="status">{pending && slow && asleep ? ASLEEP : ''}</span>
  </>
}
