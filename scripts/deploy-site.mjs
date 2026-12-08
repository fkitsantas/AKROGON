// npm run deploy:site
// Uploads the website of akrogon.org (website/) and restarts it. The downloads in releases/ are outside website/ and never touched.
// Guide: docs/deploy-over-ftps.md
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { defaultEnvFile, ftpEnv, ftpRemote } from './akrogon-org.mjs'

const root = path.resolve(import.meta.dirname, '..')
const url = (process.env.AKROGON_SITE_URL ?? 'https://akrogon.org').replace(/\/$/, '')
const read = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
if (read('status', '--porcelain', 'website')) throw new Error('Commit the website first: only committed code is deployed')

await ftpRemote(ftpEnv(defaultEnvFile())).site(path.join(root, 'website'))
for (let i = 0; i < 10; i++) {
  await new Promise((resolve) => setTimeout(resolve, 3000))
  const page = await fetch(`${url}/`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) }).then((r) => r.ok ? r.text() : '', () => '')
  if (page.includes('<h1>Akrogoniaios Lithos</h1>')) { console.log(`${url} serves the new website.`); process.exit(0) }
}
throw new Error(`${url} does not show the website after the upload. Check Setup Node.js App in cPanel (docs/deploy-over-ftps.md).`)
