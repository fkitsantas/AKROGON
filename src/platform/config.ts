import 'server-only'
import { chmodSync, readFileSync } from 'node:fs'
import path from 'node:path'

export type DatabaseConfig = { server: 'mariadb' | 'mysql' | 'postgres'; url: string }
export type Config = {
  pilotSecret: string
  tickSecret: string
  database: DatabaseConfig
  smtp?: { host: string; port: number; user: string; password: string; from: string; testRecipient: string }
  imapHost?: string
}

export const home = () => process.env.AKROGON_HOME ?? process.cwd()

let cached: Config | undefined
export function config(): Config {
  if (cached) return cached
  const file = path.join(home(), 'shared', 'config.json')
  const value = JSON.parse(readFileSync(file, 'utf8')) as Config
  for (const key of ['pilotSecret', 'tickSecret'] as const) {
    if (typeof value[key] !== 'string' || value[key].length < 32) throw new Error(`${key} must be at least 32 characters`)
  }
  if (!['mariadb', 'mysql', 'postgres'].includes(value.database?.server)) throw new Error('database.server is not valid')
  chmodSync(file, 0o600) // File Manager usually extracts files as world-readable
  return (cached = value)
}
