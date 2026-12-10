import type { Permission, Scope } from '../offices/permissions'

// The pure rule of who has which level in a mailbox (no database, so a test can use it alone). 1 read, 2 draft, 3 send, 4 manage; each includes the ones below.
export const READ = 1, DRAFT = 2, SEND = 3, MANAGE = 4
const OWNER: Record<string, number> = { 'mailbox.view': READ, 'mailbox.draft': DRAFT, 'mailbox.send': SEND, 'mailbox.manage': MANAGE }
export type Seat = { officeId: string; body: Scope; open: boolean; permissions: readonly Permission[] }
export type LiveGrant = { officeId: string; level: number }

// The best level over the person's seats, and the office that gave it (the acting office in the history). A seat of a closed body counts for nothing, and so does a seat of
// another body than the mailbox's: bodies are separate, and the Administrator's seat (installation) gives nothing here.
export function levelOf(seats: readonly Seat[], mailbox: { officeId: string; body: string }, grants: readonly LiveGrant[]): { level: number; officeId: string } {
  let best = { level: 0, officeId: mailbox.officeId }
  for (const seat of seats) {
    if (!seat.open || seat.body !== mailbox.body) continue
    const owner = seat.officeId === mailbox.officeId ? Math.max(0, ...seat.permissions.map((p) => OWNER[p] ?? 0)) : 0
    const granted = Math.max(0, ...grants.filter((g) => g.officeId === seat.officeId).map((g) => Math.min(g.level, SEND)))
    const level = Math.max(owner, granted)
    if (level > best.level || (level === best.level && level > 0 && seat.officeId < best.officeId)) best = { level, officeId: seat.officeId }
  }
  return best
}
