import type { Body } from '../offices/permissions'

// The degrees (levels) of each body (docs/research/plan-members-and-files.md, section 1). The database holds only the rank, 1 to 4; the words are here, and nowhere else.
// No 'server-only': tests run it as it is. Names of the Royal Arch ranks are in our own words [CHECK] by someone with current SGRAC knowledge.
export const RANKS = [1, 2, 3, 4] as const
export type Rank = (typeof RANKS)[number]
export const isRank = (value: unknown): value is Rank => (RANKS as readonly unknown[]).includes(value)
export const LADDER: Record<Body, Record<Rank, string>> = {
  lodge: { 1: 'Entered Apprentice', 2: 'Fellow Craft', 3: 'Master Mason', 4: 'Installed Master' },
  chapter: { 1: 'Companion', 2: 'Third Principal’s chair', 3: 'Second Principal’s chair', 4: 'First Principal’s chair' }, // [CHECK] wording
}
export const rankName = (body: Body, rank: number): string => (isRank(rank) ? LADDER[body][rank] : 'No degree recorded')
