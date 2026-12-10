import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { setupMode } from '../../platform/setup'
import { openBodies } from './bodies'
import { shellView } from './shell'
import { sharedSettings } from '../lodge/shared'
import type { Body } from './permissions'

// What the colours of a page follow (docs/research/craft-and-royal-arch-design.md, section 8). Display only: nothing here allows or refuses anything.
// A signed-in person sees the colours of the bodies they belong to. A visitor sees what the installation runs, never anything that depends on who they are or what their
// browser holds (the sign-in page is drawn for strangers, so it cannot tell which bodies an address belongs to). The switch's cookie is read only for a person of both.

/** Whose colours a page follows: one body's, or both. */
export type Who = 'lodge' | 'chapter' | 'both'
/** What a person of both bodies picked with the colour switch. */
export type ScopeChoice = 'lodge' | 'both' | 'chapter'
/** What a page needs to be drawn in the right colours. `join` and `scope` are set only when the page follows both bodies. */
export type Colours = { who: Who; join: 'soft' | 'line' | null; scope: 'lodge' | 'chapter' | null }
/** The cookie that holds the colour switch. It is read only for a person of both bodies. */
export const SCOPE_COOKIE = 'akrogon_scope'
const SCOPES: readonly ScopeChoice[] = ['lodge', 'both', 'chapter']
/** Reads a cookie value as a ScopeChoice, or null when it is not one. */
export const scopeChoice = (value: unknown): ScopeChoice | null => SCOPES.find((s) => s === value) ?? null

/**
 * A place on this site: one slash first, never two (a second would be another site), no backslash, no line break, and a sensible length. Anything else is the home page.
 * Only a path on this site: printable ASCII without spaces or backslashes (browsers drop a tab, so "/\t/evil" would become "//evil"), then resolved to check the origin is ours.
 */
export const backTo = (value: unknown): string => {
  if (typeof value !== "string" || !/^\/(?![/\\])[!-[\]-~]{0,200}$/.test(value)) return "/home"
  const url = new URL(value, "https://here.invalid")
  return url.origin === "https://here.invalid" ? url.pathname + url.search + url.hash : "/home"
}

/** Which colours follow from the bodies a person (or the installation) belongs to. */
export const whoOf = (bodies: readonly Body[]): Who => (bodies.length > 1 ? 'both' : bodies[0] === 'chapter' ? 'chapter' : 'lodge')

const blue: Colours = { who: 'lodge', join: null, scope: null }
const within = <T,>(work: Promise<T>, fallback: T, ms = 1000): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([work.catch(() => fallback), new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms) })]).finally(() => clearTimeout(timer))
}
/**
 * Never throws and never waits long: setup has no database, /maintenance may have one that is busy, and a page must still be drawn, in the lodge's blue.
 */
export const colours = cache(async (): Promise<Colours> => {
  if (setupMode()) return blue
  return within((async (): Promise<Colours> => {
    const view = await shellView()
    const who = view.person ? view.who : whoOf(await openBodies())
    if (who !== 'both') return { who, join: null, scope: null }
    const [shared, asked] = await Promise.all([sharedSettings().catch(() => null), view.person ? cookies().then((c) => scopeChoice(c.get(SCOPE_COOKIE)?.value)) : null])
    return { who, join: shared?.joinStyle ?? 'soft', scope: asked === 'lodge' || asked === 'chapter' ? asked : null }
  })(), blue)
})
