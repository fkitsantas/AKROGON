'use client'
import { usePathname } from 'next/navigation'

// Lodge, Both, Chapter: for a person who belongs to both, to look at one body at a time. A plain form that sets a cookie (api/scope) and comes back to this page
// (the layout is not drawn again on a move, so the address is read here, as the menu reads it).
export function Scope({ scope }: { scope: 'lodge' | 'both' | 'chapter' }) {
  const path = usePathname()
  return <form className="scope" method="post" action="/api/scope" aria-label="Which body to show">
    <input type="hidden" name="back" value={path || '/home'} />
    {(['lodge', 'both', 'chapter'] as const).map((s) => <button key={s} type="submit" name="scope" value={s} aria-pressed={s === scope}>{s === 'both' ? 'Both' : s === 'lodge' ? 'Lodge' : 'Chapter'}</button>)}
  </form>
}
