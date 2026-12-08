// The launcher must never put the previous release back once a migration may have begun (docs/deployment-strategy.md, "Upgrades"),
// however many copies start at once. The same checks run with the launcher that 0.0.6 and every copy deployed before this step already
// have (tests/fixtures/launcher-deccd8f.js, as committed in deccd8f), which does not know the rule: for it the release side must hold,
// and tests/maintenance-database.test.mjs checks that. Here that launcher is the control that shows the test can see a revert.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { startApp } from './support/app.mjs'
import { mark, stateFile } from './support/maintenance.mjs'

const root = path.resolve(import.meta.dirname, '..')
const { version: current } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const loader = path.join(import.meta.dirname, 'support/host-loader.cjs')
const database = { server: 'mariadb', url: 'mysql://nobody:nothing@127.0.0.1:1/none' }
const COPIES = 15
const next = '99.0.0'

// An installed copy whose pointer is on the new release, and whose update is `pending` again with a first start long ago: the state in
// which a launcher goes back at once. The watchdog is 2 seconds instead of 45.
async function copy(launcher) {
  const app = await startApp({ database, prepare: (home) => {
    cpSync(path.join(home, 'releases', current), path.join(home, 'releases', next), { recursive: true })
    const file = path.join(home, 'releases', next, 'package.json')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), version: next }))
    writeFileSync(path.join(home, 'current.txt'), next)
    if (launcher === 'old') copyFileSync(path.join(import.meta.dirname, 'fixtures/launcher-deccd8f.js'), path.join(home, 'app.js'))
    writeFileSync(path.join(home, 'app.js'), readFileSync(path.join(home, 'app.js'), 'utf8').replace('45_000', '2_000'))
  } })
  await app.stop({ keep: true })
  const pending = { state: 'pending', from: current, to: next, startedAt: new Date().toISOString(), starts: 3, firstStart: Date.now() - 120_000 }
  writeFileSync(path.join(app.home, 'update.json'), JSON.stringify(pending))
  return { app, pending }
}
async function startTogether(app) {
  const copies = []
  for (let i = 0; i < COPIES; i++) copies.push(spawn(process.execPath, ['-r', loader, path.join(app.home, 'app.js')], { stdio: 'ignore', env: { PATH: process.env.PATH, TEST_SOCKET: path.join(app.base, `c${i}`) } }))
  await new Promise((resolve) => setTimeout(resolve, 6000)) // longer than the watchdog and the "did not start" rule need
  for (const one of copies) one.kill('SIGKILL')
  await Promise.all(copies.map((one) => new Promise((resolve) => (one.exitCode !== null || one.signalCode ? resolve() : one.once('exit', resolve)))))
}
const pointerOf = (app) => readFileSync(path.join(app.home, 'current.txt'), 'utf8').trim()

for (const launcher of ['new', 'old']) for (const [state, goesBack] of [['migrating', false], ['failed', false], ['restoring', false], ['unreadable', false], ['prepared', true], ['preparing', true], ['none', true]]) {
  // The old launcher knows nothing of the file, so it goes back every time: that is the control.
  const reverts = launcher === 'old' || goesBack
  test(`${COPIES} copies of the ${launcher} launcher start at once with the state ${state} and ${reverts ? 'go back' : 'stay on the new release'}`, async () => {
    const { app, pending } = await copy(launcher)
    try {
      if (state === 'unreadable') writeFileSync(stateFile(app), '{ broken')
      else if (state !== 'none') mark(app, { state })
      await startTogether(app)
      assert.equal(pointerOf(app), reverts ? current : next)
      const after = JSON.parse(readFileSync(path.join(app.home, 'update.json'), 'utf8'))
      if (!reverts) assert.deepEqual(after, pending, 'not even the start counter was written')
      else assert.equal(after.state, 'failed')
      assert.ok(existsSync(path.join(app.home, 'releases', next)))
    } finally { rmSync(app.base, { recursive: true, force: true }) }
  })
}
