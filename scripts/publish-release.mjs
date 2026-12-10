// npm run publish:release -- preview|stable
// Builds, tests, signs and publishes the version in package.json to akrogon.org over FTPS. Guide: docs/releases/README.md
// Run it from Development (preview) or main (stable) with everything committed and pushed. Needs lftp, the FTP account file and the signing key (both mode 600, outside the repository),
// and TEST_DATABASES if the database tests are to run. Only the zip, its hash, the source zip and the signed latest.json go up: the signing key and the FTP account never leave this computer and are never printed.
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { defaultEnvFile, ftpEnv, ftpRemote } from './akrogon-org.mjs'
import { order, publishToSite } from './release-upload.mjs'

const root = path.resolve(import.meta.dirname, '..')
const channel = process.argv[2]
const branch = { preview: 'Development', stable: 'main' }[channel]
if (!branch) throw new Error('Usage: npm run publish:release -- preview|stable')
const publicUrl = (process.env.AKROGON_RELEASES_URL ?? 'https://akrogon.org/releases').replace(/\/$/, '')
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' })
const read = (command, ...args) => execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const tag = `v${version}`
const notesFile = path.join(root, `docs/releases/${version}.md`)
const keyFile = process.env.AKROGON_SIGNING_KEY ?? path.join(homedir(), '.config/akrogon-release/signing.key')
const commit = read('git', 'rev-parse', 'HEAD')
const unchanged = () => { if (read('git', 'status', '--porcelain') || read('git', 'rev-parse', 'HEAD') !== commit) throw new Error('Commit everything first: only committed code is published') }

if (read('git', 'branch', '--show-current') !== branch) throw new Error(`Publish ${channel} releases from ${branch}`)
unchanged()
run('git', 'fetch', '-q', 'origin')
if (read('git', 'rev-parse', `origin/${branch}`) !== commit) throw new Error(`Push ${branch} first`)
if (!existsSync(notesFile)) throw new Error(`Write what changed, for lodges, in docs/releases/${version}.md`)
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`${version} must be three numbers`)
if (read('git', 'tag', '--list', tag) || read('git', 'ls-remote', '--tags', 'origin', `refs/tags/${tag}`)) throw new Error(`${tag} already exists: raise the version in package.json`)
if (statSync(keyFile).mode & 0o077) throw new Error(`${keyFile} is readable by others: chmod 600 it`)
// The FTP account is read here but kept out of this process's environment: only the upload step is given it.
const remote = ftpRemote(ftpEnv(defaultEnvFile()))
// Early, so that a version that is too low is found before the build. publishToSite() asks again just before it uploads.
// Also the version tags: the first listing of an empty akrogon.org says nothing, and a tag is a version that was published somewhere.
const published = [...await remote.versions(), ...read('git', 'tag', '--list', 'v*').split('\n').map((t) => t.slice(1)).filter((v) => /^\d+\.\d+\.\d+$/.test(v))]
if (published.some((v) => order(v) >= order(version))) throw new Error(`${version} must be higher than every published version (${published.join(', ')})`)

process.env.BUILD_SHA = commit
run('npm', 'ci', '--ignore-scripts')
run('npm', 'run', 'typecheck')
run('npm', 'run', 'release')
run('npm', 'test')
if (!process.env.TEST_DATABASES) console.log('Note: the database tests were skipped (TEST_DATABASES is not set).')
unchanged()

const zipFile = path.join(root, `dist/akrogon-${version}.zip`)
const sourceFile = path.join(root, `dist/akrogon-${version}-source.zip`)
run('git', 'archive', '--format=zip', `--prefix=akrogon-${version}/`, '-o', sourceFile, commit) // the source of exactly this commit, as the AGPL asks
const zip = readFileSync(zipFile)
const { node, migrations } = JSON.parse(readFileSync(path.join(root, 'dist/slot/release.json'), 'utf8'))
const notes = readFileSync(notesFile, 'utf8').trim()
const signed = JSON.stringify({ version, channel, sha256: createHash('sha256').update(zip).digest('hex'), size: zip.length, node, migrations, notes, released: new Date().toISOString().slice(0, 10) })
const signature = sign(null, Buffer.from(signed), createPrivateKey(readFileSync(keyFile)))
// Installed copies check with this public key, so a signature it does not accept would strand every lodge.
const publicKey = createPublicKey(readFileSync(path.join(root, 'release-key.pem')))
if (!verify(null, Buffer.from(signed), publicKey, signature)) throw new Error('The signing key does not match release-key.pem')
const feedFile = path.join(root, 'dist/latest.json')
writeFileSync(feedFile, JSON.stringify({ signed, signature: signature.toString('base64') }))

// The zip, hash and source go up first, and latest.json last. If anything fails before it, installed copies still see the old one.
await publishToSite({ remote, publicUrl, version, channel, files: [zipFile, zipFile + '.sha256', sourceFile], feedFile, publicKey })
// The tag stays in the repository as the record of the commit. Nothing depends on GitHub for the release itself.
run('git', 'tag', '-a', tag, commit, '-m', `Akrogon ${version}`)
run('git', 'push', 'origin', `refs/tags/${tag}`)
console.log(`Published ${tag} (${channel}) at ${publicUrl}.`)
