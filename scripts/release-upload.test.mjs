// The order of an upload to akrogon.org, run against a folder served as plain files, with an upload that fails half way.
// Needs no release, database or network. The FTP transport (scripts/deploy/deploy.sh release-*) is not covered here.
// Run with: node --test scripts/release-upload.test.mjs. Its test keys and FTP file are made in a temporary folder and removed afterwards.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpFolder } from '../tests/support/tmp.mjs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { childEnv, ftpEnv } from './akrogon-org.mjs'
import { staticSite } from '../tests/support/update-site.mjs'
import { publishToSite } from './release-upload.mjs'

const work = tmpFolder('akrogon-upload-')
const served = path.join(work, 'releases')
const keys = generateKeyPairSync('ed25519')
const retry = { attempts: 1, delay: 0 }
let server, publicUrl

before(async () => {
  mkdirSync(served)
  server = staticSite(served, '/releases')
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  publicUrl = `http://127.0.0.1:${server.address().port}/releases`
})
after(() => { server.close(); rmSync(work, { recursive: true, force: true }) })

// Files as the build leaves them in dist/, and the signed latest.json.
function build(version, channel = 'stable') {
  const dist = path.join(work, `dist-${version}-${channel}`)
  mkdirSync(dist, { recursive: true })
  const zip = Buffer.from(`zip of ${version}`.repeat(1000))
  const names = { zip: path.join(dist, `akrogon-${version}.zip`), sha: path.join(dist, `akrogon-${version}.zip.sha256`), source: path.join(dist, `akrogon-${version}-source.zip`) }
  const sha256 = createHash('sha256').update(zip).digest('hex')
  writeFileSync(names.zip, zip)
  writeFileSync(names.sha, `${sha256}  akrogon-${version}.zip\n`)
  writeFileSync(names.source, `source of ${version}`)
  const signed = JSON.stringify({ version, channel, sha256, size: zip.length, node: '22.17.0', migrations: [], notes: 'n', released: '2026-12-08' })
  const feedFile = path.join(dist, 'latest.json')
  writeFileSync(feedFile, JSON.stringify({ signed, signature: sign(null, Buffer.from(signed), keys.privateKey).toString('base64') }))
  return { version, channel, files: [names.zip, names.sha, names.source], feedFile }
}

// The same steps as deploy.sh release-*, on a folder: a version folder appears whole by rename, a feed by rename, nothing is replaced.
// `fault(name)` may throw to break the upload at that step.
function folderRemote(fault = () => {}) {
  const log = []
  return {
    log,
    versions: async () => { log.push('versions'); fault('versions'); return existsSync(path.join(served, 'download')) ? readdirSync(path.join(served, 'download')).filter((n) => /^v\d+\.\d+\.\d+$/.test(n)).map((n) => n.slice(1)) : [] },
    uploadVersion: async (version, files) => {
      log.push(`version ${version}`)
      const incoming = path.join(served, 'download', `incoming-${version}`)
      rmSync(incoming, { recursive: true, force: true })
      mkdirSync(incoming, { recursive: true })
      for (const file of files) { fault('file'); cpSync(file, path.join(incoming, path.basename(file))) }
      fault('version-rename')
      if (existsSync(path.join(served, 'download', `v${version}`))) throw new Error('already published')
      renameSync(incoming, path.join(served, 'download', `v${version}`))
    },
    replaceFeed: async (file, remotePath) => {
      log.push(`feed ${remotePath}`)
      mkdirSync(path.dirname(path.join(served, remotePath)), { recursive: true })
      cpSync(file, path.join(served, remotePath + '.new'))
      fault('feed-rename')
      renameSync(path.join(served, remotePath + '.new'), path.join(served, remotePath))
    },
  }
}
const publish = (release, remote) => publishToSite({ remote, publicUrl, publicKey: keys.publicKey, retry, ...release })
const live = async (url) => { const r = await fetch(`${publicUrl}/${url}`); return { status: r.status, text: await r.text() } }
const liveVersion = async (url) => {
  const { status, text } = await live(url)
  if (status !== 200) return status
  const { signed, signature } = JSON.parse(text)
  assert.ok(verify(null, Buffer.from(signed), keys.publicKey, Buffer.from(signature, 'base64')), 'the served feed has a valid signature')
  return JSON.parse(signed).version
}
const fresh = () => { rmSync(served, { recursive: true, force: true }); mkdirSync(served) }
const failOn = (name, nth = 1) => { let seen = 0; return (step) => { if (step === name && ++seen === nth) throw new Error(`broken at ${name}`) } }

test('a version goes up whole, and latest.json is the last file written', async () => {
  fresh()
  await publish(build('1.0.0'), folderRemote())
  const remote = folderRemote()
  await publish(build('1.1.0'), remote)
  assert.deepEqual(remote.log, ['versions', 'version 1.1.0', 'feed download/preview/latest.json', 'feed latest/download/latest.json'])
  assert.equal(await liveVersion('latest/download/latest.json'), '1.1.0')
  assert.equal(await liveVersion('download/preview/latest.json'), '1.1.0')
  assert.equal((await live('download/v1.1.0/akrogon-1.1.0.zip')).status, 200)
  assert.equal((await live('download/v1.1.0/akrogon-1.1.0-source.zip')).text, 'source of 1.1.0')
})

test('a preview writes only the preview feed', async () => {
  fresh()
  await publish(build('1.0.0'), folderRemote())
  await publish(build('1.1.0', 'preview'), folderRemote())
  assert.equal(await liveVersion('latest/download/latest.json'), '1.0.0')
  assert.equal(await liveVersion('download/preview/latest.json'), '1.1.0')
})

for (const [name, fault, after_] of [
  ['the second file of the version', failOn('file', 2), { stable: '1.0.0', preview: '1.0.0', zip: 404 }],
  ['the rename of the version folder', failOn('version-rename'), { stable: '1.0.0', preview: '1.0.0', zip: 404 }],
  ['the first feed', failOn('feed-rename', 1), { stable: '1.0.0', preview: '1.0.0', zip: 200 }],
  ['the last feed', failOn('feed-rename', 2), { stable: '1.0.0', preview: '1.1.0', zip: 200 }],
]) {
  test(`an upload that fails at ${name} leaves the old latest.json valid and served, and can be repeated`, async () => {
    fresh()
    await publish(build('1.0.0'), folderRemote())
    await assert.rejects(publish(build('1.1.0'), folderRemote(fault)), /broken at/)
    assert.equal(await liveVersion('latest/download/latest.json'), after_.stable)
    assert.equal(await liveVersion('download/preview/latest.json'), after_.preview)
    assert.equal((await live('download/v1.1.0/akrogon-1.1.0.zip')).status, after_.zip)
    // The repeat: a zip that was published but not offered is "published" to the version check, so the number goes up.
    if (after_.zip === 404) { await publish(build('1.1.0'), folderRemote()); assert.equal(await liveVersion('latest/download/latest.json'), '1.1.0') }
    else await assert.rejects(publish(build('1.1.0'), folderRemote()), /higher than every published version/)
  })
}

test('a version that is not higher than every published one is refused before anything is written', async () => {
  fresh()
  await publish(build('1.2.0'), folderRemote())
  for (const version of ['1.2.0', '1.1.9', '0.9.0', '1.2.0']) {
    const remote = folderRemote()
    await assert.rejects(publish(build(version), remote), /higher than every published version/)
    assert.deepEqual(remote.log, ['versions'])
  }
  assert.equal(await liveVersion('latest/download/latest.json'), '1.2.0')
})

test('a failed listing stops the upload: nothing is written and nothing is taken as "not published"', async () => {
  fresh()
  await publish(build('1.0.0'), folderRemote())
  const remote = folderRemote(failOn('versions'))
  await assert.rejects(publish(build('1.1.0'), remote), /broken at versions/)
  assert.deepEqual(remote.log, ['versions'])
  assert.equal(await liveVersion('latest/download/latest.json'), '1.0.0')
})

test('a zip that the public address serves differently from the signed one stops before latest.json', async () => {
  fresh()
  await publish(build('1.0.0'), folderRemote())
  const remote = folderRemote()
  const upload = remote.uploadVersion
  remote.uploadVersion = async (version, files) => { await upload(version, files); writeFileSync(path.join(served, 'download/v1.1.0/akrogon-1.1.0.zip'), 'tampered') }
  await assert.rejects(publish(build('1.1.0'), remote), /not the one signed/)
  assert.equal(await liveVersion('latest/download/latest.json'), '1.0.0')
  assert.ok(!remote.log.some((l) => l.startsWith('feed')))
})

test('a feed signed by another key is refused before anything is uploaded', async () => {
  fresh()
  const release = build('1.0.0')
  const { signed } = JSON.parse(readFileSync(release.feedFile, 'utf8'))
  writeFileSync(release.feedFile, JSON.stringify({ signed, signature: sign(null, Buffer.from(signed), generateKeyPairSync('ed25519').privateKey).toString('base64') }))
  const remote = folderRemote()
  await assert.rejects(publish(release, remote), /signature does not match/)
  assert.deepEqual(remote.log, ['versions'])
})

test('the FTP account file must be private and complete', () => {
  const file = path.join(work, 'deploy.env')
  writeFileSync(file, '# account\nFTP_SERVER=ftp.example.test\nFTP_USERNAME="user"\r\nFTP_PASSWORD=pa=ss\nOTHER=1\n')
  chmodSync(file, 0o644)
  assert.throws(() => ftpEnv(file), /readable by others/)
  chmodSync(file, 0o600)
  assert.deepEqual(ftpEnv(file), { FTP_SERVER: 'ftp.example.test', FTP_USERNAME: 'user', FTP_PASSWORD: 'pa=ss' })
  writeFileSync(file, 'FTP_SERVER=x\n')
  assert.throws(() => ftpEnv(file), /must be in/)
})

test('a DEPLOY_FTP_INSECURE left in the shell never reaches a real publish; only a test can ask for it', () => {
  process.env.DEPLOY_FTP_INSECURE = '1'
  try {
    const account = { FTP_SERVER: 's', FTP_USERNAME: 'u', FTP_PASSWORD: 'p' }
    assert.equal(childEnv(account).DEPLOY_FTP_INSECURE, undefined)
    assert.equal(childEnv(account, {}).DEPLOY_FTP_INSECURE, undefined)
    assert.equal(childEnv(account, { insecure: true }).DEPLOY_FTP_INSECURE, '1')
    assert.equal(childEnv(account).FTP_PASSWORD, 'p')
  } finally { delete process.env.DEPLOY_FTP_INSECURE }
})
