// Server only. Reads shared/config.json (secrets, web addresses, database, mail, update settings).

import 'server-only'
import { chmodSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { hostPattern } from './hosts'

/** Which database family and how to reach it. */
export type DatabaseConfig = { server: 'mariadb' | 'mysql' | 'postgres'; url: string }
/** The checked contents of config.json. */
export type Config = {
  pilotSecret: string
  tickSecret: string
  hosts: string[] // the lodge's web addresses; the first is the main one
  database: DatabaseConfig
  smtp?: { host: string; port: number; user: string; password: string; from: string; testRecipient: string }
  imapHost?: string
  updates?: { channel?: 'stable' | 'preview' | 'off'; automatic?: boolean; url?: string }
}

/** The release folder (AKROGON_HOME), or the working directory. */
export const home = () => process.env.AKROGON_HOME ?? process.cwd()
// Node 22 quotes part of the text in its own message, which would put secrets in the error log.
/** Reads a JSON file that holds secrets, with an error that never quotes its contents. */
export function parseSecret(file: string): unknown {
  const text = readFileSync(file, 'utf8')
  try { return JSON.parse(text) } catch { throw new Error(`${file} is not valid JSON`) }
}
/** The folder that outlives every release: config, keys, backups, files. */
export const shared = () => process.env.AKROGON_SHARED ?? path.join(home(), 'shared')
/** Where backups are written. */
export const backupsFolder = () => path.join(shared(), 'backups')

// Read again when the file changes (its size, time or inode), so that a setting saved by the wizard is picked up by every process
// without a restart. A write is always a rename or a link, which changes the inode even when the clock is coarse.
let cached: { value: Config; stamp: string } | undefined
let warned = '' // the changed file that was already reported: once per change, not once per request
/** The checked settings, re-read whenever the file changes. Throws if the file is missing or invalid and no good copy is held. */
export function config(): Config {
  const file = path.join(shared(), 'config.json')
  let stamp: string
  try { const s = statSync(file); stamp = `${s.ino}:${s.size}:${s.mtimeMs}` } catch (error) {
    if (cached) return cached.value // some ways of replacing a file remove it for a moment
    // Next turns a thrown "no such file" into a 404, so say what is wrong and fail as any other damage does. A copy with no keys either is setup mode (src/proxy.ts).
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`${file} is missing. A new installation has no keys either and opens the setup page; if this one has been set up before, restore the file from your copy`)
    throw error
  }
  if (cached?.stamp === stamp) return cached.value
  try { return read(file, stamp) } catch (error) {
    // Somebody may be saving the file halfway in File Manager: a process that has a good copy keeps it, and says so once. A new process has none and fails.
    if (!cached) throw error
    if (warned !== stamp) { warned = stamp; console.error('config.json was changed and cannot be read. The last good copy is still in use:', (error as Error).message.replace(file, 'config.json').slice(0, 120)) }
    return cached.value
  }
}
function read(file: string, stamp: string): Config {
  chmodSync(file, 0o600) // before anything can fail: File Manager usually extracts files as world-readable
  const value = parseSecret(file) as Config
  for (const key of ['pilotSecret', 'tickSecret'] as const) {
    if (!/^[0-9a-f]{64}$/.test(value[key])) throw new Error(`${key} must be the output of: openssl rand -hex 32`)
  }
  if (value.pilotSecret === value.tickSecret) throw new Error('pilotSecret and tickSecret must be different')
  const { hosts } = value
  if (!Array.isArray(hosts) || !hosts.length || hosts.length > 20 || new Set(hosts).size !== hosts.length || !hosts.every((h) => typeof h === 'string' && hostPattern.test(h))) {
    throw new Error('hosts must list the web addresses of the lodge, in lower case, without https://, for example ["lodge.example.org"]. The first is the main one')
  }
  if (!['mariadb', 'mysql', 'postgres'].includes(value.database?.server)) throw new Error('database.server is not valid')
  const { channel = 'stable', url = 'https://' } = value.updates ?? {}
  if (!['stable', 'preview', 'off'].includes(channel)) throw new Error('updates.channel must be stable, preview or off')
  if (!/^(https:\/\/|http:\/\/127\.0\.0\.1:\d+$)/.test(url)) throw new Error('updates.url must start with https://')
  cached = { value, stamp }
  return value
}
