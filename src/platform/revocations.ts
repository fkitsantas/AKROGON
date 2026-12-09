import 'server-only'
import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, constants, fsyncSync, openSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { shared } from './config'

// <shared>/revocations.jsonl: what a restore of an older backup must not undo (docs/research/plan-members-and-files.md, section 10). It lives outside the database and the backups, so a
// restore does not replace it. Only an erasure writes to it so far. One line per fact, ids and times only, never a name, an address or any other personal data:
//   {"kind":"anonymised","id":<person id>,"at":<time>,"n":<random id of this attempt>}
//   {"kind":"withdrawn","n":<the same>}      the erasure did not commit: the line above does not count
// The file is only ever appended to, so two writers cannot lose each other's lines. Each line is synced before the call returns.
// Why this order (erasure.ts, eraseMember): the line is written as the LAST step before the commit and withdrawn if the commit fails. A line written after the commit could be lost by a
// crash between the two, and an erased person would come back after a restore; a line written first would be left by every refused attempt. A crash between the line and the commit leaves a
// line for an erasure that every check had already allowed: a restore then erases a person that an officer meant to erase. That is the one leftover, and it is harmless to a member's access.
const file = () => path.join(shared(), 'revocations.jsonl')

function append(line: object): void {
  const fd = openSync(file(), constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT, 0o600)
  try { appendFileSync(fd, `${JSON.stringify(line)}\n`); fsyncSync(fd) } finally { closeSync(fd) }
}

// Returns the attempt's id, to be given to withdrawErasure if the erasure does not commit. Throws if the line cannot be written: then the erasure must not go on.
export function recordErasure(personId: string): string {
  const n = randomUUID()
  append({ kind: 'anonymised', id: personId, at: new Date().toISOString(), n })
  return n
}
export function withdrawErasure(n: string): void { append({ kind: 'withdrawn', n }) }

// The people whose erasure committed (or may have), once each.
export function erasedPeople(): string[] {
  let text: string
  try { text = readFileSync(file(), 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error }
  const lines = text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as { kind: string; id?: string; n: string })
  const withdrawn = new Set(lines.filter((l) => l.kind === 'withdrawn').map((l) => l.n))
  return [...new Set(lines.filter((l) => l.kind === 'anonymised' && !withdrawn.has(l.n)).map((l) => l.id!))]
}
