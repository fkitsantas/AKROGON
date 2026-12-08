'use client'
import { useEffect, useRef, useState } from 'react'
import { say } from './say'

const changed = (el: Element): boolean => {
  if (el instanceof HTMLInputElement) {
    if (['hidden', 'submit', 'button', 'reset'].includes(el.type) || el.dataset.keep !== undefined) return false
    return el.type === 'checkbox' || el.type === 'radio' ? el.checked !== el.defaultChecked : el.value !== el.defaultValue
  }
  if (el instanceof HTMLTextAreaElement) return el.value !== el.defaultValue
  if (el instanceof HTMLSelectElement) return [...el.options].some((o) => o.selected !== o.defaultSelected)
  return false
}

// "Unsaved changes": a bar that appears when a form's values differ from what it was drawn with. It says how many, and offers Save and Undo.
// The form keeps its own Save button, so without JavaScript nothing is lost. `form` is the id of the form. Mark a control data-keep to leave it out.
export function SaveBar({ form, what = 'the changes' }: { form: string; what?: string }) {
  const [count, setCount] = useState(0)
  const [sending, setSending] = useState(false)
  const guard = useRef(false) // set at the first submit, cleared when the form resets after its action
  useEffect(() => {
    const el = document.getElementById(form)
    if (!(el instanceof HTMLFormElement)) return
    const measure = () => setCount([...el.elements].filter(changed).length)
    const later = () => setTimeout(measure, 0) // a reset puts the old values back after its event
    const submit = (e: Event) => { if (guard.current) e.preventDefault(); else { guard.current = true; setSending(true) } }
    const done = () => { guard.current = false; setSending(false); later() }
    el.addEventListener('input', measure); el.addEventListener('change', measure); el.addEventListener('reset', done); el.addEventListener('submit', submit)
    return () => { el.removeEventListener('input', measure); el.removeEventListener('change', measure); el.removeEventListener('reset', done); el.removeEventListener('submit', submit) }
  }, [form])
  const text = count === 1 ? '1 change is not saved yet.' : `${count} changes are not saved yet.`
  return <>
    <p className="sr" role="status">{count ? text : ''}</p>
    {count > 0 && <div className="savebar" role="region" aria-label="Unsaved changes">
      <p aria-hidden="true">{text}</p>
      <button type="button" className="plain" onClick={() => { const el = document.getElementById(form); if (el instanceof HTMLFormElement) { el.reset(); el.querySelector<HTMLElement>('input:not([type=hidden]),select,textarea')?.focus(); say('Changes undone.') } }}>Undo changes</button>
      <button form={form} aria-disabled={sending || undefined} onClick={(e) => { if (sending) e.preventDefault() }}>{sending ? 'Saving…' : `Save ${what}`}</button>
    </div>}
  </>
}
