'use strict'
// The website of Akrogoniaios Lithos (akrogon.org). Not part of the lodge software or its release zip.
// It serves a start page and the files that installed copies of Akrogon download to update themselves. No cookies, no log,
// no dependencies. The releases folder is set by AKROGON_RELEASES and lives outside this folder, so deploying the site cannot delete it.
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { pipeline } = require('node:stream')

const V = String.raw`\d{1,5}\.\d{1,5}\.\d{1,5}`
// The only names that are served. They are matched on the raw address, never decoded, so %2e, %2f and a backslash match nothing.
// The version in the folder and in the file name must be the same one.
const FEEDS = new Set(['/releases/latest/download/latest.json', '/releases/download/preview/latest.json'])
const FILE = new RegExp(String.raw`^/releases/download/v(${V})/akrogon-\1(\.zip|\.zip\.sha256|-source\.zip)$`)
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' }

function describe(url) {
  const name = url.split('?')[0]
  const rel = name.slice('/releases/'.length)
  // The feed must never be kept by Cloudflare, a zip never changes.
  if (FEEDS.has(name)) return { rel, type: 'application/json', cache: 'no-store' }
  if (!FILE.test(name)) return null
  const type = name.endsWith('.sha256') ? 'text/plain; charset=utf-8' : 'application/zip'
  return { rel, type, cache: 'public, max-age=31536000, immutable', download: path.basename(name) }
}

// One regular file inside the folder: nothing on the way to it, or itself, is a link (realpath equals the joined path).
async function open(root, rel) {
  let handle
  try {
    const full = path.join(root, rel)
    if ((await fsp.realpath(full)) !== full) return null
    handle = await fsp.open(full, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
    const stat = await handle.stat()
    if (stat.isFile()) return { handle, size: stat.size }
  } catch { /* falls through */ }
  await handle?.close().catch(() => {})
  return null
}

const page = (version) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Akrogoniaios Lithos</title>
<style>body{font:1.125rem/1.6 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:1.5rem;color:#111;background:#fff}a{color:#00428a}a:focus-visible{outline:3px solid #b8860b;outline-offset:2px}</style>
</head>
<body>
<main>
<h1>Akrogoniaios Lithos</h1>
<p>Akrogon: the Digital Cornerstone of the Lodge. Free, open-source software that each lodge installs and runs for itself.</p>
<h2>Download</h2>
${version
    ? `<p>The newest stable version is ${version}.</p>
<ul>
<li><a href="/releases/download/v${version}/akrogon-${version}.zip">akrogon-${version}.zip</a></li>
<li><a href="/releases/download/v${version}/akrogon-${version}.zip.sha256">akrogon-${version}.zip.sha256</a> (to check the download)</li>
<li><a href="/releases/download/v${version}/akrogon-${version}-source.zip">akrogon-${version}-source.zip</a> (the source code)</li>
</ul>`
    : '<p>No stable version has been published yet.</p>'}
<p>This website sells nothing and never connects to a lodge&rsquo;s installation or data. An installed copy only downloads the public files listed here.</p>
</main>
</body>
</html>
`

// The newest stable version, only if its zip is really there. Only a version in the strict pattern is ever put in the page.
async function newest(root) {
  const feed = await open(root, 'latest/download/latest.json')
  if (!feed) return null
  let version
  try {
    if (feed.size > 100_000) return null
    version = JSON.parse(JSON.parse(await feed.handle.readFile('utf8')).signed).version
  } catch { return null } finally { await feed.handle.close().catch(() => {}) }
  if (typeof version !== 'string' || !new RegExp(`^${V}$`).test(version)) return null
  const zip = await open(root, `download/v${version}/akrogon-${version}.zip`)
  await zip?.handle.close()
  return zip ? version : null
}

function handler(releases) {
  return async (req, res) => {
    const reply = (status, headers, body) => { res.writeHead(status, { ...SAFE, ...headers }); res.end(req.method === 'HEAD' ? undefined : body) }
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' }, 'Method not allowed\n')
      const root = releases ? await fsp.realpath(releases).catch(() => null) : null
      if (req.url.split('?')[0] === '/') {
        const body = Buffer.from(page(root && await newest(root)))
        return reply(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': body.length, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" }, body)
      }
      const wanted = describe(req.url)
      const file = wanted && root && await open(root, wanted.rel)
      // A 404 is no-store too: a cached 404 would hide a file published later.
      if (!file) return reply(404, { 'content-type': 'text/plain; charset=utf-8' }, 'Not found\n')
      res.writeHead(200, { ...SAFE, 'cache-control': wanted.cache, 'content-type': wanted.type, 'content-length': file.size, ...(wanted.download && { 'content-disposition': `attachment; filename="${wanted.download}"` }) })
      if (req.method === 'HEAD') { await file.handle.close(); return res.end() }
      pipeline(file.handle.createReadStream(), res, () => {}) // streamed; closes the file, and ends the answer if the read fails
    } catch { if (!res.headersSent) { res.writeHead(500, SAFE); res.end() } else res.destroy() }
  }
}

module.exports = { handler }
