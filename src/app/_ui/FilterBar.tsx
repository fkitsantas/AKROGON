'use client'
import { useRef, useState, type ReactNode } from 'react'

export type Chip = { value: string; label: string }

// Filters that answer at once, for rows already on the page. Each row of `target` (the id of its list) carries data-text (what a search matches) and,
// if there are chips, data-group. The form is a real GET form with a visible "Show the list" button: without JavaScript the page filters on the
// server (it reads ?q and ?group). With JavaScript the list changes as the person types (after 400 ms) or chooses; the controls keep the focus; the
// result is said as a count, never the list. "The list changes as you choose." is said once near the controls (WCAG 3.2.2).
export function FilterBar({ target, label, noun, chips, q = '', group = '', summary }: { target: string; label: string; noun: string; chips?: Chip[]; q?: string; group?: string; summary?: ReactNode }) {
  const form = useRef<HTMLFormElement>(null)
  const status = useRef<HTMLParagraphElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [active, setActive] = useState(!!(q || group)) // "Clear the filters" is offered only while a filter is on
  const apply = () => {
    const f = form.current, list = document.getElementById(target)
    if (!f || !list) return
    const data = new FormData(f)
    const text = String(data.get('q') ?? '').trim().toLowerCase(), chosen = String(data.get('group') ?? '')
    let shown = 0
    const rows = [...list.children] as HTMLElement[]
    for (const row of rows) {
      const show = (!text || (row.dataset.text ?? '').toLowerCase().includes(text)) && (!chosen || row.dataset.group === chosen)
      row.hidden = !show
      if (show) shown++
    }
    list.setAttribute('aria-busy', 'false')
    setActive(!!(text || chosen))
    if (status.current) status.current.textContent = shown ? `${shown} of ${rows.length} ${noun} shown.` : `No ${noun} match. Clear the filters.`
    history.replaceState(null, '', `${location.pathname}${text || chosen ? `?${new URLSearchParams([...(text ? [['q', text]] : []), ...(chosen ? [['group', chosen]] : [])])}` : ''}`)
  }
  const soon = () => { clearTimeout(timer.current); timer.current = setTimeout(apply, 400) }
  return <form ref={form} method="get" className="filter sheet" role="search" aria-label={label} onSubmit={(e) => { e.preventDefault(); apply() }}>
    <div className="fs"><label htmlFor={`${target}-q`}>{label}</label>
      <input id={`${target}-q`} type="search" name="q" defaultValue={q} autoComplete="off" onInput={soon} /></div>
    {chips && <fieldset><legend>Show</legend>
      {[{ value: '', label: 'All' }, ...chips].map((c) => <label key={c.value} className="chip"><input type="radio" name="group" value={c.value} defaultChecked={c.value === group} onChange={apply} />{c.label}</label>)}
    </fieldset>}
    {summary && <p className="fsum">{summary}</p>}
    {active && <button type="button" className="link" onClick={() => { form.current?.reset(); const q = form.current?.elements.namedItem('q'); if (q instanceof HTMLInputElement) { q.value = ''; q.focus() } form.current?.querySelectorAll<HTMLInputElement>('input[name=group]').forEach((r) => { r.checked = r.value === '' }); apply() }}>Clear the filters</button>}
    {/* Without JavaScript the list is filtered by the server, so the button is needed; with it nothing is drawn, so nothing jumps. */}
    <noscript><div className="acts"><button>Show the list</button></div></noscript>
    <p ref={status} role="status" className="say" />
  </form>
}
