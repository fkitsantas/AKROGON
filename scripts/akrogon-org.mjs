// How the maintainer's computer reaches akrogon.org: the same FTP account file and the same lftp commands (scripts/deploy/deploy.sh) as a deployment.
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const deploy = path.resolve(import.meta.dirname, 'deploy/deploy.sh')
export const defaultEnvFile = () => process.env.AKROGON_DEPLOY_ENV ?? path.join(homedir(), '.config/akrogon/deploy.env')

// Read as plain text and never run, as scripts/deploy/local.sh does. The values are returned to the caller only.
export function ftpEnv(file) {
  if (statSync(file).mode & 0o077) throw new Error(`${file} is readable by others: chmod 600 it.`)
  const env = {}
  for (let line of readFileSync(file, 'utf8').split('\n')) {
    line = line.replace(/\r$/, '')
    const at = line.indexOf('=')
    if (!line || line.startsWith('#') || at < 1) continue
    const key = line.slice(0, at), value = line.slice(at + 1).replace(/^(["'])(.*)\1$/, '$2')
    if (['FTP_SERVER', 'FTP_USERNAME', 'FTP_PASSWORD'].includes(key)) env[key] = value
  }
  if (!env.FTP_SERVER || !env.FTP_USERNAME || !env.FTP_PASSWORD) throw new Error(`FTP_SERVER, FTP_USERNAME and FTP_PASSWORD must be in ${file}.`)
  return env
}

// Only the upload step gets the password: it is never put in this process's own environment, so npm ci, the build and the tests do not see it.
export function ftpRemote(env) {
  const run = (...args) => execFileSync('bash', [deploy, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  return {
    // A failed listing throws. An empty one means that nothing is published.
    versions: async () => run('release-list').split('\n').map((l) => /(?:^|\/)v(\d{1,5}\.\d{1,5}\.\d{1,5})\/?$/.exec(l.trim())?.[1]).filter(Boolean),
    uploadVersion: async (version, files) => { run('release-version', version, ...files) },
    replaceFeed: async (file, remote) => { run('release-feed', file, remote) },
    site: async (dir) => { run('site', dir) },
  }
}
