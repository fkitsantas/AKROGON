import type { ReactNode } from 'react'
import { colours } from '../../modules/offices/colour'
import { shellView } from '../../modules/offices/shell'
import { Shell } from '../_ui/Shell'

// The frame of every page of the members' area: one menu that stays mounted while the page area changes (and shows loading.tsx while the next page is made).
// It decides what is SHOWN only (shellView); every page and service still checks its own permission. A person who is not signed in gets the same frame with
// no menu, and the page's own refusal inside it. The public website, sign-in, setup and maintenance are outside this group and never use it.
export default async function MembersLayout({ children }: { children: ReactNode }) {
  const [view, { scope }] = await Promise.all([shellView(), colours()])
  return <Shell view={view} scope={scope ?? 'both'}>{children}</Shell>
}
