// Finds a Server Action or route handler that reaches no guard (docs/security-model.md: "a test calls every service and route without permission").
// It reads the source: every exported function of every actions.ts and route.ts must call a guard itself, or call a function that does, or be on
// the short list of deliberate exceptions. Comments are removed before matching. A name counts only through the module it is imported from
// (or defined in), so a function of the same name in another module, or a word in a comment, hides nothing.
// Limit: it is a scan of text, not of what runs; the tests in sign-in.test.mjs prove the refusal for the pages that matter most.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { tmpFolder } from './support/tmp.mjs'

const root = path.resolve(import.meta.dirname, '..')
// A guard is a call that throws or refuses for a person without permission, and the file that defines it.
const GUARDS = {
  requirePermission: 'modules/offices/guard', requireHolder: 'modules/offices/guard', requireSession: 'modules/offices/guard', requirePilot: 'modules/offices/guard', pilotPermitted: 'modules/offices/guard',
  requirePermissionIn: 'modules/offices/guard',
  requireMaintenanceAccess: 'modules/maintenance/access', maintenanceAllowed: 'modules/maintenance/access',
  requireSetup: 'modules/setup/access',
  requireMemberOf: 'modules/members/access', // a member of the body
  requirePerson: 'modules/auth/session', // a person's own pages: a valid session, no office
  liveReader: 'modules/notices/service', liveNotices: 'modules/notices/service', // the live notices: gives nothing (null, and the route answers 401) unless a person is signed in; reads only their own
}
// Deliberate exceptions, each with its own check: health answers anyone, the scope switch keeps a display preference in a cookie, the tick needs its secret, sign-in is how a person gets a session
// (the pilot's and the maintenance page's own sign-in too). Nothing else may be here.
const EXCEPTIONS = new Set([
  'src/app/api/health/route.ts', 'src/app/api/internal/tick/route.ts', 'src/app/api/scope/route.ts', // scope: sets a display preference, reads and changes no record
  'src/app/sign-in/actions.ts',
  'src/app/pilot/actions.ts:signIn', 'src/app/maintenance/actions.ts:signIn', 'src/app/setup/actions.ts:enterSetupCode',
])

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
const strip = (text) => text.replace(/\/\*[^]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
// Splits a file into its top-level functions: name -> text.
function functions(text) {
  const out = new Map()
  const starts = [...text.matchAll(/^(?:export )?(?:async )?function (\w+)|^(?:export )?const (\w+) = (?:async )?[(\w]/gm)]
  starts.forEach((m, i) => out.set(m[1] ?? m[2], text.slice(m.index, starts[i + 1]?.index ?? text.length)))
  return out
}
const exported = (text) => [...text.matchAll(/^export (?:async )?function (\w+)|^export const (\w+) = /gm)].map((m) => m[1] ?? m[2]).filter((n) => !/^(dynamic|metadata|runtime|maxDuration)$/.test(n))
const resolveModule = (from, specifier) => {
  const base = path.resolve(path.dirname(from), specifier)
  return ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((ext) => base + ext).find((f) => existsSync(f)) ?? null
}
// name -> the file it comes from: what the file imports from a relative module, as written (`a as b` maps b to a).
const imports = (file, text) => {
  const out = new Map()
  for (const [, names, specifier] of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'(\.[^']*)'/g)) {
    const target = resolveModule(file, specifier)
    if (target) for (const part of names.split(',')) { const [original, alias] = part.trim().replace(/^type /, '').split(/\s+as\s+/); if (original) out.set(alias ?? original, { file: target, name: original }) }
  }
  return out
}

export function unguarded(srcDir) {
  const files = walk(srcDir).filter((f) => /\.tsx?$/.test(f))
  const parsed = new Map(files.map((f) => { const text = strip(readFileSync(f, 'utf8')); return [f, { text, own: functions(text), from: imports(f, text) }] }))
  const guardFile = (name) => path.join(srcDir, `${GUARDS[name]}.ts`)
  const guarded = (file, body, seen = new Set()) => {
    const { own, from } = parsed.get(file)
    for (const [, called] of body.matchAll(/\b(\w+)\s*\(/g)) {
      if (called in GUARDS && from.get(called) && from.get(called).file === guardFile(called)) return true
    }
    for (const [, word] of body.matchAll(/\b(\w+)\b/g)) {
      const target = from.has(word) ? from.get(word) : own.has(word) ? { file, name: word } : null // imported from where it says, or defined here
      if (!target || !parsed.has(target.file)) continue
      const key = `${target.file}:${target.name}`
      if (seen.has(key)) continue
      seen.add(key)
      const next = parsed.get(target.file).own.get(target.name)
      if (next && guarded(target.file, next, seen)) return true
    }
    return false
  }
  const missing = []
  for (const file of files.filter((f) => /[\\/](actions\.ts|route\.ts)$/.test(f))) {
    const relative = path.relative(path.dirname(srcDir), file).split(path.sep).join('/')
    if (EXCEPTIONS.has(relative)) continue
    const { text, own } = parsed.get(file)
    for (const name of exported(text)) if (!EXCEPTIONS.has(`${relative}:${name}`) && !guarded(file, own.get(name) ?? text.slice(text.indexOf(`export const ${name}`)), new Set([`${file}:${name}`]))) missing.push(`${relative}: ${name}`)
  }
  return missing
}

test('every Server Action and route handler reaches a guard, or is a listed exception', () => {
  assert.deepEqual(unguarded(path.join(root, 'src')), [])
})

test('the scan finds an action without a guard, one that only mentions a guard in a comment, and a guard of the same name from another module', () => {
  const dir = tmpFolder('akrogon-guards-')
  try {
    for (const folder of ['src/app/x', 'src/modules/m', 'src/modules/offices']) mkdirSync(path.join(dir, folder), { recursive: true })
    writeFileSync(path.join(dir, 'src/modules/offices/guard.ts'), 'export async function requirePermission(p: string) {\n  throw new Error(p)\n}\n')
    writeFileSync(path.join(dir, 'src/modules/m/fake.ts'), 'export async function requirePermission(p: string) {\n  return p\n}\n')
    writeFileSync(path.join(dir, 'src/modules/m/service.ts'), "import { requirePermission } from '../offices/guard'\nexport async function safe() {\n  await requirePermission('a')\n}\nexport async function unsafe() {\n  return 1 // requirePermission('a') would go here\n}\n/* requirePermission('b') */\nexport async function alsoUnsafe() {\n  return 3\n}\n")
    writeFileSync(path.join(dir, 'src/app/x/actions.ts'), "'use server'\nimport { safe, unsafe, alsoUnsafe } from '../../modules/m/service'\nexport async function good() {\n  await safe()\n}\nexport async function bad() {\n  await unsafe()\n}\nexport async function commented() {\n  // requirePermission('x')\n  await alsoUnsafe()\n}\nexport async function worse() {\n  return 2\n}\n")
    writeFileSync(path.join(dir, 'src/app/x/other.ts'), '')
    mkdirSync(path.join(dir, 'src/app/y'), { recursive: true })
    writeFileSync(path.join(dir, 'src/app/y/actions.ts'), "import { requirePermission } from '../../modules/m/fake'\nexport async function lookalike() {\n  await requirePermission('a')\n}\n")
    // The setup guard counts only from its own module.
    mkdirSync(path.join(dir, 'src/modules/setup'), { recursive: true })
    writeFileSync(path.join(dir, 'src/modules/setup/access.ts'), 'export async function requireSetup() {\n  throw new Error(\'FORBIDDEN\')\n}\n')
    writeFileSync(path.join(dir, 'src/modules/m/fake.ts'), 'export async function requirePermission(p: string) {\n  return p\n}\nexport async function requireSetup() {\n  return 1\n}\n')
    mkdirSync(path.join(dir, 'src/app/s'), { recursive: true })
    writeFileSync(path.join(dir, 'src/app/s/actions.ts'), "import { requireSetup } from '../../modules/setup/access'\nimport { requireSetup as fake } from '../../modules/m/fake'\nexport async function genuine() {\n  await requireSetup()\n}\nexport async function pretend() {\n  await fake()\n}\n")
    // A person's own pages: requirePerson counts only from modules/auth/session.
    mkdirSync(path.join(dir, 'src/modules/auth'), { recursive: true })
    mkdirSync(path.join(dir, 'src/app/p'), { recursive: true })
    writeFileSync(path.join(dir, 'src/modules/auth/session.ts'), "export async function requirePerson() {\n  throw new Error('FORBIDDEN')\n}\n")
    writeFileSync(path.join(dir, 'src/modules/m/fake.ts'), 'export async function requirePerson() {\n  return 1\n}\nexport async function requirePermission(p: string) {\n  return p\n}\nexport async function requireSetup() {\n  return 1\n}\n')
    writeFileSync(path.join(dir, 'src/app/p/actions.ts'), "import { requirePerson } from '../../modules/auth/session'\nimport { requirePerson as fake } from '../../modules/m/fake'\nexport async function own() {\n  await requirePerson()\n}\nexport async function pretendOwn() {\n  await fake()\n}\nexport async function nothing() {\n  return 1\n}\n")
    writeFileSync(path.join(dir, 'src/app/x/route.ts'), 'export async function POST() {\n  return new Response()\n}\n')
    assert.deepEqual(unguarded(path.join(dir, 'src')).sort(), ['src/app/p/actions.ts: nothing', 'src/app/p/actions.ts: pretendOwn', 'src/app/s/actions.ts: pretend', 'src/app/x/actions.ts: bad', 'src/app/x/actions.ts: commented', 'src/app/x/actions.ts: worse', 'src/app/x/route.ts: POST', 'src/app/y/actions.ts: lookalike'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the handover guards are known to the scan: an action behind requireHolder or requireSession passes, and one that imports a lookalike does not', () => {
  const dir = tmpFolder('akrogon-guards-')
  try {
    for (const folder of ['src/app/h', 'src/modules/offices', 'src/modules/m']) mkdirSync(path.join(dir, folder), { recursive: true })
    writeFileSync(path.join(dir, 'src/modules/offices/guard.ts'), "export async function requireHolder(id: string) {\n  throw new Error(id)\n}\nexport async function requireSession() {\n  throw new Error('x')\n}\n")
    writeFileSync(path.join(dir, 'src/modules/m/fake.ts'), 'export async function requireHolder(id: string) {\n  return id\n}\n')
    writeFileSync(path.join(dir, 'src/modules/m/service.ts'), "import { requireHolder, requireSession } from '../offices/guard'\nexport async function approve() {\n  await requireHolder('o')\n}\nexport async function mine() {\n  await requireSession()\n}\n")
    writeFileSync(path.join(dir, 'src/app/h/actions.ts'), "import { approve, mine } from '../../modules/m/service'\nimport { requireHolder } from '../../modules/m/fake'\nexport async function a() {\n  await approve()\n}\nexport async function b() {\n  await mine()\n}\nexport async function c() {\n  await requireHolder('o')\n}\n")
    assert.deepEqual(unguarded(path.join(dir, 'src')), ['src/app/h/actions.ts: c'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('every action of the offices page is scanned, none is an exception, and each reaches the guard through the office services', () => {
  const file = path.join(root, 'src/app/(members)/offices/actions.ts')
  const names = [...readFileSync(file, 'utf8').matchAll(/^export async function (\w+)/gm)].map((m) => m[1]).sort()
  assert.deepEqual(names, ['archiveOfficeAction', 'assignPersonAction', 'createOfficeAction', 'endAssignmentAction', 'moveOfficeAction', 'saveOfficeAction', 'setPermissionsAction'])
  assert.ok(![...EXCEPTIONS].some((e) => e.includes('src/app/(members)/offices')), 'no exception')
  assert.deepEqual(unguarded(path.join(root, 'src')).filter((m) => m.includes('src/app/(members)/offices')), [])
  // Every service function the actions call checks its own permission, and refuses the pilot secret's actor.
  const service = readFileSync(path.join(root, 'src/modules/offices/service.ts'), 'utf8')
  for (const name of ['createOffice', 'editOffice', 'setSeats', 'moveOffice', 'archiveOffice', 'setPermissions', 'assignPerson', 'endAssignment']) {
    const body = service.slice(service.indexOf(`export async function ${name}(`)).split(/\nexport /)[0]
    assert.match(body, /await officer\('offices\.manage', /, name)
  }
})

test('every action of an office\'s tasks is scanned, none is an exception, and each task service function checks its right in that office itself', () => {
  const file = path.join(root, 'src/app/(members)/offices/[id]/actions.ts')
  const names = [...readFileSync(file, 'utf8').matchAll(/^export async function (\w+)/gm)].map((m) => m[1]).sort()
  assert.deepEqual(names, ['addTaskAction', 'completeTaskAction', 'editTaskAction', 'reopenTaskAction'])
  assert.ok(![...EXCEPTIONS].some((e) => e.includes('src/app/(members)/offices')), 'no exception')
  assert.deepEqual(unguarded(path.join(root, 'src')).filter((m) => m.includes('offices/[id]')), [])
  // The guard that counts here is the one that looks at THAT office: requirePermission would let an Administrator through to every office's tasks.
  const service = readFileSync(path.join(root, 'src/modules/tasks/service.ts'), 'utf8')
  assert.doesNotMatch(service.replace(/\/\/.*$/gm, ''), /\brequirePermission\(/)
  assert.match(service, /requirePermissionIn\('tasks\.manage', officeId\)/)
  for (const name of ['listTasks', 'addTask', 'completeTask', 'reopenTask', 'editTask']) {
    const body = service.slice(service.indexOf(`export async function ${name}(`)).split(/\nexport /)[0]
    assert.match(body, /await member\(officeId\)/, name)
  }
})

test('the scan counts requirePermissionIn only from the guard module', () => {
  const dir = tmpFolder('akrogon-guards-')
  try {
    for (const folder of ['src/app/x', 'src/modules/m', 'src/modules/offices']) mkdirSync(path.join(dir, folder), { recursive: true })
    writeFileSync(path.join(dir, 'src/modules/offices/guard.ts'), 'export async function requirePermissionIn(p: string, o: string) {\n  throw new Error(p + o)\n}\n')
    writeFileSync(path.join(dir, 'src/modules/m/fake.ts'), 'export async function requirePermissionIn(p: string, o: string) {\n  return p + o\n}\n')
    writeFileSync(path.join(dir, 'src/app/x/actions.ts'), "import { requirePermissionIn } from '../../modules/offices/guard'\nimport { requirePermissionIn as fake } from '../../modules/m/fake'\nexport async function genuine() {\n  await requirePermissionIn('a', 'b')\n}\nexport async function pretend() {\n  await fake('a', 'b')\n}\n")
    assert.deepEqual(unguarded(path.join(dir, 'src')), ['src/app/x/actions.ts: pretend'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
