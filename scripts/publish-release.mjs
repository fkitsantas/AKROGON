// npm run publish:release -- preview|stable
// Builds, tests, signs and publishes the version in package.json as a GitHub Release. Guide: docs/releases/README.md
import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const repository = 'fkitsantas/AKROGON'
const channel = process.argv[2]
const branch = { preview: 'Development', stable: 'main' }[channel]
if (!branch) throw new Error('Usage: npm run publish:release -- preview|stable')
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' })
const read = (command, ...args) => execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const exists = (tag) => { try { read('gh', 'release', 'view', tag, '-R', repository); return true } catch { return false } }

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
if (exists(tag)) throw new Error(`${tag} is already published: raise the version in package.json`)
// A lower number would never be installed, and would hide the newer one from installed copies.
const order = (v) => v.split('.').reduce((total, n) => total * 100_000 + Number(n), 0)
const published = JSON.parse(read('gh', 'release', 'list', '-R', repository, '--limit', '100', '--json', 'tagName')).map((r) => r.tagName.slice(1)).filter((v) => /^\d+\.\d+\.\d+$/.test(v))
if (!/^\d+\.\d+\.\d+$/.test(version) || published.some((v) => order(v) >= order(version))) throw new Error(`${version} must be three numbers and higher than every published version`)
if (statSync(keyFile).mode & 0o077) throw new Error(`${keyFile} is readable by others: chmod 600 it`)

process.env.BUILD_SHA = commit
run('npm', 'ci', '--ignore-scripts')
run('npm', 'run', 'typecheck')
run('npm', 'run', 'release')
run('npm', 'test')
if (!process.env.TEST_DATABASES) console.log('Note: the database tests were skipped (TEST_DATABASES is not set).')
unchanged()

const zipFile = path.join(root, `dist/akrogon-${version}.zip`)
const zip = readFileSync(zipFile)
const { node, migrations } = JSON.parse(readFileSync(path.join(root, 'dist/slot/release.json'), 'utf8'))
const notes = readFileSync(notesFile, 'utf8').trim()
const signed = JSON.stringify({ version, channel, sha256: createHash('sha256').update(zip).digest('hex'), size: zip.length, node, migrations, notes, released: new Date().toISOString().slice(0, 10) })
const signature = sign(null, Buffer.from(signed), createPrivateKey(readFileSync(keyFile)))
// Installed copies check with this public key, so a signature it does not accept would strand every lodge.
if (!verify(null, Buffer.from(signed), createPublicKey(readFileSync(path.join(root, 'release-key.pem'))), signature)) throw new Error('The signing key does not match release-key.pem')
const feed = path.join(root, 'dist/latest.json')
writeFileSync(feed, JSON.stringify({ signed, signature: signature.toString('base64') }))

// A draft is invisible until it has every file. Preview copies follow the "preview" release, which always points at the newest.
run('gh', 'release', 'create', tag, zipFile, zipFile + '.sha256', feed, '-R', repository, '--draft', '--target', commit, '--title', `Akrogon ${version}`, '--notes-file', notesFile, ...(channel === 'preview' ? ['--prerelease'] : []))
run('gh', 'release', 'edit', tag, '-R', repository, '--draft=false', ...(channel === 'stable' ? ['--latest'] : []))
if (!exists('preview')) run('gh', 'release', 'create', 'preview', '-R', repository, '--prerelease', '--target', commit, '--title', 'Newest test version (for installed copies)', '--notes', 'Installed copies that receive test versions read this file to find the newest one. To install Akrogon, use a numbered release instead.')
run('gh', 'release', 'upload', 'preview', feed, '-R', repository, '--clobber')
console.log(`Published ${tag} (${channel}).`)
