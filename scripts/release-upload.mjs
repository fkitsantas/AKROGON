// The upload order for akrogon.org, apart from the transport so that a test can run it against a folder and break it half way.
// `remote` is { versions(), uploadVersion(version, files), replaceFeed(file, path) } (scripts/akrogon-org.mjs).
// It uploads only what its caller names. It never holds a key: the feed is signed before it gets here, and it only checks that signature with the public key.
import { createHash, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'

const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/
export const order = (v) => v.split('.').reduce((total, n) => total * 100_000 + Number(n), 0)
export const feedPaths = (channel) => ['download/preview/latest.json', ...(channel === 'stable' ? ['latest/download/latest.json'] : [])] // the stable one is the last file written

async function fetched(url, { attempts = 4, delay = 3000 } = {}) {
  let last
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((resolve) => setTimeout(resolve, delay))
    try {
      const response = await fetch(url, { cache: 'no-store', headers: { 'user-agent': 'Akrogon-publish' }, signal: AbortSignal.timeout(120_000), redirect: 'error' })
      if (response.ok) return Buffer.from(await response.arrayBuffer())
      last = `answered ${response.status}`
    } catch (error) { last = error.message }
  }
  throw new Error(`${url} ${last}`)
}

// Zip, hash and source first (as one folder that appears whole), a check through the public address, then the feeds, then a check of them.
// Nothing here replaces a published version. `files` is [zip, zip.sha256, source zip]; `feedFile` is the signed latest.json.
export async function publishToSite({ remote, publicUrl, version, channel, files, feedFile, publicKey, retry }) {
  const feed = readFileSync(feedFile, 'utf8')
  if (!VERSION.test(version)) throw new Error(`${version} must be three numbers`)
  // A lower number would never be installed, and would hide the newer one from installed copies. A failed listing stops here.
  const published = await remote.versions()
  if (published.some((v) => order(v) >= order(version))) throw new Error(`${version} must be higher than every published version (${published.join(', ')})`)
  const { signed, signature } = JSON.parse(feed)
  const manifest = JSON.parse(signed)
  if (manifest.version !== version || manifest.channel !== channel) throw new Error('The signed file does not name this version and channel')
  if (!verify(null, Buffer.from(signed), publicKey, Buffer.from(signature, 'base64'))) throw new Error('The signature does not match the public key')

  await remote.uploadVersion(version, files)
  const base = `${publicUrl}/download/v${version}`
  const zip = await fetched(`${base}/akrogon-${version}.zip`, retry)
  const hash = createHash('sha256').update(zip).digest('hex')
  if (hash !== manifest.sha256 || zip.length !== manifest.size) throw new Error(`The zip at ${base} is not the one signed (hash or size): latest.json was not changed`)
  if (!(await fetched(`${base}/akrogon-${version}.zip.sha256`, retry)).toString().startsWith(hash)) throw new Error('The published .sha256 file does not match: latest.json was not changed')
  // Nothing says the source is the same commit as the zip, but a missing or empty one must stop the release.
  if (!(await fetched(`${base}/akrogon-${version}-source.zip`, retry)).length) throw new Error('The published source is empty: latest.json was not changed')

  for (const feedPath of feedPaths(channel)) {
    await remote.replaceFeed(feedFile, feedPath)
    const live = await fetched(`${publicUrl}/${feedPath}`, retry)
    const answer = JSON.parse(live.toString('utf8'))
    if (live.toString('utf8') !== feed || !verify(null, Buffer.from(answer.signed), publicKey, Buffer.from(answer.signature, 'base64'))) throw new Error(`${publicUrl}/${feedPath} does not serve the signed file`)
  }
}

