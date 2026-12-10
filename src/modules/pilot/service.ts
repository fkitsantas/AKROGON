// Host checks from the pilot phase: events, restart, test email and the report behind /pilot. The routes that call them check the pilot secret (pilot/access.ts) or the guard.

import 'server-only'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import path from 'node:path'
import { config, home, shared } from '../../platform/config'
import { entityManager, pendingMigrations, query } from '../../platform/db'
import { readiness as fileStore } from '../../platform/filestore'
import { sendMail } from '../../platform/mail'
import { PilotEvent } from './entities'

// Distinguishes processes, so idle stops, restarts and extra processes show up in the event list.
const store = globalThis as { akrogonProcessId?: string }
const processId = (store.akrogonProcessId ??= `${process.pid}-${randomUUID().slice(0, 8)}`)
/**
 * The id and uptime of this process, so restarts and extra processes show in the events.
 */
export const currentProcess = () => ({ processId, uptimeSeconds: Math.round(process.uptime()) })

/**
 * Writes a host event. No permission check: only server code calls it.
 */
export async function record(kind: string, detail: Record<string, unknown> = {}) {
  const em = await entityManager()
  em.create(PilotEvent, { kind, detail, processId })
  await em.flush()
}

/**
 * The latest 30 host events.
 */
export async function recentEvents() {
  const em = await entityManager()
  return (await em.find(PilotEvent, {}, { orderBy: { createdAt: 'desc' }, limit: 30 }))
    .map(({ kind, detail, processId, createdAt }) => ({ kind, detail, processId, at: createdAt.toISOString() }))
}

/**
 * Asks Passenger to restart the app by touching tmp/restart.txt.
 */
export function restart() {
  mkdirSync(path.join(home(), 'tmp'), { recursive: true })
  writeFileSync(path.join(home(), 'tmp', 'restart.txt'), new Date().toISOString())
}

/**
 * Sends a test message to the configured test address. Throws SMTP_NOT_CONFIGURED without settings.
 */
export async function sendTestEmail() {
  if (!config().smtp) throw new Error('SMTP_NOT_CONFIGURED')
  return sendMail(config().smtp!.testRecipient, 'Akrogon pilot', 'This host can send email from Akrogon.')
}

const reachable = (host: string, port: number) => new Promise<string>((resolve) => {
  const socket = connect({ host, port, timeout: 5000 })
  const done = (result: string) => { socket.destroy(); resolve(result) }
  socket.once('connect', () => done('open')).once('timeout', () => done('timeout'))
    .once('error', (error: NodeJS.ErrnoException) => done(error.code ?? 'failed'))
})

const attempt = async (work: () => unknown) => {
  try { return await work() } catch (error) { return { failed: (error as NodeJS.ErrnoException).code ?? (error as Error).name } }
}

/**
 * The host report for /pilot: process, limits, disk, database, mail ports and events. Each part fails on its own, as an error code.
 */
export async function report(requestHeaders: Headers) {
  const { database, smtp, imapHost } = config()
  const shown = /^(host|x-forwarded-.*|x-real-ip|forwarded|via|cf-.*|x-request-.*|x-https|front-end-https)$/i
  const { blocks = 0, bavail = 0, bsize = 0, ffree = 0 } = statfsSync(home())
  const glibc = (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } })?.header?.glibcVersionRuntime
  return {
    version: process.env.AKROGON_VERSION,
    process: {
      ...currentProcess(), node: process.version, platform: `${process.platform}-${process.arch}`, glibc: glibc ?? null,
      memoryMB: Math.round(process.memoryUsage.rss() / 1048576),
      loader: 'PhusionPassenger' in globalThis ? 'passenger' : process.env.LSNODE_ROOT ? 'litespeed' : 'none detected',
      // Must be port 1 on cPanel: this is where Next sends cookies when an action redirects.
      nextInternalOrigin: process.env.__NEXT_PRIVATE_ORIGIN ?? null,
    },
    limits: await attempt(() => readFileSync('/proc/self/limits', 'utf8').split('\n').filter((l) => /processes|open files|address space/i.test(l)).map((l) => l.trim().replace(/\s+/g, ' '))),
    files: {
      sharedWritable: await attempt(() => { accessSync(shared(), constants.W_OK); return true }),
      freeMB: Math.round((bavail * bsize) / 1048576), totalMB: Math.round((blocks * bsize) / 1048576), freeInodes: ffree,
    },
    fileStore: await attempt(() => fileStore()),
    forwardedHeaders: Object.fromEntries([...requestHeaders].filter(([name]) => shown.test(name))),
    database: await attempt(async () => ({
      configured: database.server, version: (await query<{ v: string }>('select version() as v'))[0]?.v,
      logging: database.server === 'postgres' ? null : await attempt(async () => (await query('select @@log_bin as log_bin, @@binlog_format as binlog_format'))[0]),
      pendingMigrations: await pendingMigrations(),
    })),
    mailPorts: Object.fromEntries(await Promise.all([
      ...(smtp ? [465, 587].map(async (port) => [`smtp ${port}`, await reachable(smtp.host, port)]) : []),
      ...(imapHost ? [(async () => [`imap 993`, await reachable(imapHost, 993)])()] : []),
    ])),
    events: await attempt(recentEvents),
  }
}
