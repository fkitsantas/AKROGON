import type { Body } from '../offices/permissions'

// The degrees (levels) of each body (docs/research/plan-members-and-files.md, section 1). The database holds only the rank, 1 to 4; the words are here, and nowhere else.
// No 'server-only': tests run it as it is. The names of the Royal Arch ranks were confirmed by the owner on 9 December 2026.
export const RANKS = [1, 2, 3, 4] as const
/**
 * A rank, 1 to 4.
 */
export type Rank = (typeof RANKS)[number]
/**
 * True when the value is a rank.
 */
export const isRank = (value: unknown): value is Rank => (RANKS as readonly unknown[]).includes(value)
/**
 * The name of each rank in each body.
 */
export const LADDER: Record<Body, Record<Rank, string>> = {
  lodge: { 1: 'Entered Apprentice', 2: 'Fellow Craft', 3: 'Master Mason', 4: 'Installed Master' },
  chapter: { 1: 'Companion', 2: 'Third Principal’s chair', 3: 'Second Principal’s chair', 4: 'First Principal’s chair' },
}
/**
 * The name of a rank in a body; "No degree recorded" for 0 or anything else.
 */
export const rankName = (body: Body, rank: number): string => (isRank(rank) ? LADDER[body][rank] : 'No degree recorded')
