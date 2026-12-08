// Loaded with -r into the app's process. At a chosen write of a state file it kills the process with SIGKILL, just before or just after
// the file is put in place, or it makes the write fail as a full disk does (ENOSPC). Nothing happens unless FAILPOINT is set:
//   FAILPOINT={"file":"maintenance.json","match":{"state":"migrating"},"when":"before"|"after","action":"kill"|"ENOSPC","skip":0}
// `match` compares fields of the JSON being written (a dotted name such as restore.phase goes inside; completedLength compares completed.length). `skip` lets that many matching writes pass.
// FULL_BACKUP_DISK=1 makes statfsSync report no free space for the backups folder.
const fs = require('node:fs')
const path = require('node:path')

const spec = JSON.parse(process.env.FAILPOINT || 'null')
if (spec) {
  let skip = spec.skip ?? 0
  const matches = (text) => {
    if (!spec.match) return true
    try {
      const value = JSON.parse(text)
      return Object.entries(spec.match).every(([key, expected]) => (key === 'completedLength' ? value.completed?.length === expected : key.split('.').reduce((v, part) => v?.[part], value) === expected))
    } catch { return false }
  }
  const mine = (target) => path.basename(String(target)) === spec.file
  const due = (text) => matches(text) && skip-- <= 0
  const die = () => process.kill(process.pid, 'SIGKILL')
  const noSpace = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
  for (const name of ['renameSync', 'linkSync']) {
    const original = fs[name]
    fs[name] = function (from, to) {
      if (spec.action !== 'kill' || !mine(to)) return original.apply(this, arguments)
      const hit = due(fs.readFileSync(from, 'utf8'))
      if (hit && spec.when === 'before') die()
      const result = original.apply(this, arguments)
      if (hit) die()
      return result
    }
  }
  if (spec.action === 'ENOSPC') {
    const tracked = new Set(), openSync = fs.openSync, writeSync = fs.writeSync, writeFileSync = fs.writeFileSync
    const temporary = (target) => path.basename(String(target)).startsWith(spec.file + '.')
    fs.openSync = function (target) { const fd = openSync.apply(this, arguments); if (temporary(target)) tracked.add(fd); return fd }
    fs.writeSync = function (fd, text) { if (tracked.has(fd) && due(String(text))) throw noSpace(); return writeSync.apply(this, arguments) }
    fs.writeFileSync = function (target, text) { if (temporary(target) && due(String(text))) throw noSpace(); return writeFileSync.apply(this, arguments) }
  }
}
if (process.env.FULL_BACKUP_DISK) {
  const statfsSync = fs.statfsSync
  fs.statfsSync = function (target) {
    const result = statfsSync.apply(this, arguments)
    return String(target).endsWith(`${path.sep}backups`) ? { ...result, bavail: 0 } : result
  }
}
