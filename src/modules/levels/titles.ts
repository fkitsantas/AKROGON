import type { Body } from '../offices/permissions'

// The style of a person's name in a body (docs/research/craft-and-royal-arch-design.md, section 6). Display only: NO access function imports this file (members/access.ts,
// levels/rank.ts, files/), because a title never gives access. No 'server-only': tests run it as it is.
// Suggested from the degree: Craft Rule 6 gives "W." to Masters of lodges, present and past, and "Brother" to all others; Royal Arch Regulation 4 gives "Excellent" to Principals
// of chapters, present and past, and "Companion" to all others. The degree is set by a person, never derived from a seat, so a past Master counts once their level is recorded.
// Grand ranks cannot be derived and are an override, chosen from a short list. The abbreviations and the lists below were confirmed by the owner on 9 December 2026.
export const OVERRIDES: Record<Body, readonly string[]> = {
  lodge: ['Bro.', 'W.Bro.', 'V.W.Bro.', 'R.W.Bro.', 'M.W.Bro.'],
  chapter: ['Comp.', 'E.Comp.', 'V.E.Comp.', 'R.E.Comp.', 'M.E.Comp.'],
}
/**
 * True when the value is one of the body's override styles.
 */
export const isOverride = (body: Body, value: unknown): value is string => typeof value === 'string' && OVERRIDES[body].includes(value)
/**
 * The style suggested by the degree alone.
 */
export const suggestedStyle = (body: Body, rank: number): string => (body === 'chapter' ? (rank >= 2 ? 'E.Comp.' : 'Comp.') : rank >= 4 ? 'W.Bro.' : 'Bro.')
/**
 * The style to show: the chosen override if it is valid, else the suggestion.
 */
export const styleFor = (body: Body, rank: number, override?: string | null): string => (override && isOverride(body, override) ? override : suggestedStyle(body, rank))
