import type { ReactNode } from 'react'
import { shellView } from '../../modules/offices/shell'
import { Shell } from './Shell'

// What every page of the members' area is wrapped in. `current` is the address of the page, for the menu; `title` is the page's name, which is also its h1.
// A person who is not signed in gets the same frame with no menu and no name, and the page's own refusal inside it.
export async function Members({ title, current, children }: { title: string; current?: string; children: ReactNode }) {
  return <Shell view={await shellView()} title={title} current={current}>{children}</Shell>
}
