// Deleting a message on the mail server, decided without touching the server (docs/research/plan-mailboxes.md, deleting). Pure: no database, no network.
// The rule of the owner (#86): Akrogon downloads mail and never deletes anything on the server by itself. Reading (sync) is read-only, and retention (parse.ts, sync.ts `pruneMailbox`)
// removes only Akrogon's own copies. The server changes only when a person in Akrogon asks to delete a message, and then only that one message, found by its folder's
// UIDVALIDITY and its UID, and only after its Message-ID has been compared.
const COMMON_TRASH = /^(trash|deleted items|deleted messages|bin|inbox\.trash|inbox\/trash)$/i

// The Trash folder: the one the server names as such (special-use \Trash), else a common name; null when there is none (nothing is made up).
export function trashOf(folders: readonly { path: string; specialUse?: string | null }[]): string | null {
  return (folders.find((f) => f.specialUse === '\\Trash') ?? folders.find((f) => COMMON_TRASH.test(f.path)))?.path ?? null
}

// What to do to one UID. Moving needs MOVE (RFC 6851) or UIDPLUS: ImapFlow's move without MOVE falls back to "copy, flag, EXPUNGE", and without UIDPLUS that EXPUNGE would remove
// every message anyone flagged \Deleted in another mail program, so it is not allowed. With no Trash, the message is flagged \Deleted and expunged by UID (UID EXPUNGE, UIDPLUS);
// a server without UIDPLUS is refused (NO_SAFE_DELETE) rather than risk a plain EXPUNGE.
export type Removal = { kind: 'move'; to: string } | { kind: 'expunge' } | { kind: 'refuse'; code: 'NO_SAFE_DELETE' }
export function removalFor(trash: string | null, capabilities: { has(name: string): boolean }): Removal {
  const uidplus = capabilities.has('UIDPLUS')
  if (trash) return capabilities.has('MOVE') || uidplus ? { kind: 'move', to: trash } : { kind: 'refuse', code: 'NO_SAFE_DELETE' }
  return uidplus ? { kind: 'expunge' } : { kind: 'refuse', code: 'NO_SAFE_DELETE' }
}

// Whether the UID still means the message that was stored. `later`: the folder's UIDVALIDITY has changed since (the UID means nothing; wait for the next read to find the message again);
// `other`: the UID is now another message (its Message-ID hash differs: nothing is done); `gone`: no such UID (already deleted elsewhere: nothing to do); `same`: act.
export type Match = 'same' | 'later' | 'other' | 'gone'
export function matchOf(stored: { uidValidity: number | null; uid: number | null; idHash: string }, server: { uidValidity: number; found: { idHash: string } | null }): Match {
  if (stored.uid === null || stored.uidValidity === null || stored.uidValidity !== server.uidValidity) return 'later'
  if (!server.found) return 'gone'
  return server.found.idHash === stored.idHash ? 'same' : 'other'
}

// A failed run is tried again by the next ticks; after this many it is given up and the person is told.
export const MAX_DELETE_TRIES = 6

// The look at one UID on the server. Only a lookup that SUCCEEDS and finds no message is `missing` (already gone: nothing to do). A lookup that fails (the connection dropped, a timeout,
// a server error) is `failed`, never `missing`: the message may still be there, so the row stays pending and the try is counted.
export type Looked<T> = { kind: 'found'; value: T } | { kind: 'missing' } | { kind: 'failed' }
export async function lookup<T>(work: () => Promise<T | false | null | undefined>): Promise<Looked<T>> {
  let found: T | false | null | undefined
  try { found = await work() } catch { return { kind: 'failed' } }
  return found ? { kind: 'found', value: found } : { kind: 'missing' }
}
