// A server started by a test must stop when the test run dies, also when it is killed with SIGKILL (issue 55).
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

const loader = path.join(import.meta.dirname, 'support/host-loader.cjs')
// A killed process that nobody has collected yet is a zombie: it is gone, whatever kill(pid, 0) says. So is one that ps no longer lists.
const alive = (pid) => { try { process.kill(pid, 0) } catch { return false } return /^[^Z]/.test(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()) }

test('a process started with the test loader ends when its parent is killed', async () => {
  const script = `const { spawn } = require('node:child_process')
    const child = spawn(process.execPath, ['-r', ${JSON.stringify(loader)}, '-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    console.log(child.pid)
    setInterval(() => {}, 1000)`
  const parent = spawn(process.execPath, ['-e', script])
  let out = ''
  parent.stdout.on('data', (d) => (out += d))
  while (!out.includes('\n')) await sleep(20)
  const child = Number(out)
  assert.ok(alive(child), 'the child is running')
  await sleep(1000) // the child has started and noted who its parent is
  parent.kill('SIGKILL')
  for (let i = 0; i < 100 && alive(child); i++) await sleep(50)
  const stillThere = alive(child)
  if (stillThere) process.kill(child, 'SIGKILL')
  assert.equal(stillThere, false, 'the child stopped by itself')
})
