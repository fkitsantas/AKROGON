// Server only. Holds the lodge's two keys: one for sign-in codes and one for saved credentials. Never log them or return them to a page.

import 'server-only'
import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, fsyncSync, linkSync, openSync, unlinkSync, writeSync } from 'node:fs'
import path from 'node:path'
import { parseSecret, shared } from './config'

// The lodge's two keys (docs/security-model.md, Keys), in shared/keys.json beside config.json but never inside it:
// `deploy.sh config` replaces that file wholesale. Each purpose is a list of { id, key }; the first entry is the one to
// encrypt or sign with, later entries are old keys that are still accepted until they are retired.
/** One key as 64 hex characters, with the id that stored values name so old keys keep working after a change. */
export type Key = { id: number; key: string }
/** loginCodes protects sign-in codes; credentials protects saved passwords (SMTP, mailboxes). They must differ. */
export type Keys = { loginCodes: Key[]; credentials: Key[] }

const valid = (list: unknown): list is Key[] =>
  Array.isArray(list) && list.length > 0 && new Set(list.map((k) => k?.id)).size === list.length &&
  list.every((k) => Number.isInteger(k?.id) && k.id > 0 && /^[0-9a-f]{64}$/.test(k.key))

function read(file: string): Keys {
  chmodSync(file, 0o600) // File Manager and restores often leave files world-readable
  const keys = parseSecret(file) as Keys
  if (!valid(keys?.loginCodes) || !valid(keys.credentials)) throw new Error(`${file} is damaged. It is never replaced by new keys: saved credentials would become unreadable. Restore it from your copy of the keys`)
  if (keys.loginCodes.some((a) => keys.credentials.some((b) => a.key === b.key))) throw new Error(`${file}: the two kinds of key must be different`)
  return keys
}

// Keys never change while a process runs (a file that exists is never replaced), so this cache cannot go stale.
let cached: Keys | undefined
/** Reads the keys, making them on first use. Throws if the file is damaged: it is never replaced, because saved credentials would become unreadable. */
export function keys(): Keys {
  if (cached) return cached
  const file = path.join(shared(), 'keys.json')
  try { return (cached = read(file)) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  // Many processes may start at once and any may be killed midway. Write a private temporary file completely, then link
  // it to the real name: that is atomic, shows nobody half a file and fails if another process got there first.
  // shortcut: a missing file means new keys, which is right until something is encrypted. The first stored password must make that an error.
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`
  const fresh: Keys = { loginCodes: [{ id: 1, key: randomBytes(32).toString('hex') }], credentials: [{ id: 1, key: randomBytes(32).toString('hex') }] }
  const fd = openSync(temporary, 'wx', 0o600)
  try { writeSync(fd, JSON.stringify(fresh)); fsyncSync(fd) } finally { closeSync(fd) }
  try { linkSync(temporary, file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error } finally { unlinkSync(temporary) }
  return (cached = read(file)) // whoever won, everybody ends up with the same keys
}
