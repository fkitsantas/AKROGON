'use client'
import { useEffect, useState } from 'react'

// The list at the left of Settings: plain links to the groups, and the one that is on the screen is marked. Without JavaScript it is only links.
export function JumpList({ items }: { items: { id: string; label: string; apart?: boolean }[] }) {
  const [here, setHere] = useState('')
  useEffect(() => {
    const seen = new Map<string, boolean>()
    const pick = () => setHere(items.find((i) => seen.get(i.id))?.id ?? '')
    const watch = new IntersectionObserver((entries) => { for (const e of entries) seen.set(e.target.id, e.isIntersecting); pick() }, { rootMargin: '-10% 0px -60% 0px' })
    for (const i of items) { const el = document.getElementById(i.id); if (el) watch.observe(el) }
    return () => watch.disconnect()
  }, [items])
  return <nav aria-label="Parts of this page" className="jump"><ul>{items.map((i) => <li key={i.id} className={i.apart ? 'apart' : undefined}><a href={`#${i.id}`} aria-current={here === i.id ? 'location' : undefined}>{i.label}</a></li>)}</ul></nav>
}
