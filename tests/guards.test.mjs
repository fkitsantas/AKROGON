// Finds a Server Action or route handler that reaches no guard (docs/security-model.md: "a test calls every service and route without permission").
// It reads the source: every exported function of every actions.ts and route.ts must call a guard itself, or call a function of a module
// that does, or be on the short list of deliberate exceptions. A guard is a call that throws or refuses for a person without permission.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const GUARDS = ['requirePermission(', 'requirePilot(', 'pilotPermitted(', 'requireMaintenanceAccess(', 'maintenanceAllowed(']
// Deliberate exceptions, each with its own check: health answers anyone, the tick needs its secret, sign-in is how a person gets a session
// (the pilot's and the maintenance page's own sign-in too). Nothing else may be here.
const EXCEPTIONS = new Set([
  'src/app/api/health/route.ts', 'src/app/api/internal/tick/route.ts', 'src/app/sign-in/actions.ts',
  'src/app/pilot/actions.ts:signIn', 'src/app/maintenance/actions.ts:signIn',
])

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
// Splits a file into its top-level functions: name -> text.
function functions(text) {
  const out = new Map()
  const starts = [...text.matchAll(/^(?:export )?(?:async )?function (\w+)|^(?:export )?const (\w+) = (?:async )?[(\w]/gm)]
  starts.forEach((m, i) => out.set(m[1] ?? m[2], text.slice(m.index, starts[i + 1]?.index ?? text.length)))
  return out
}
const exported = (text) => [...text.matchAll(/^export (?:async )?function (\w+)|^export const (\w+) = /gm)].map((m) => m[1] ?? m[2]).filter((n) => !/^(dynamic|metadata|runtime|maxDuration)$/.test(n))

export function unguarded(srcDir) {
  const files = walk(srcDir)
  const modules = new Map() // function name -> its text, over every file outside src/app
  for (const file of files.filter((f) => !f.includes(`${path.sep}app${path.sep}`) && /\.tsx?$/.test(f))) for (const [name, body] of functions(readFileSync(file, 'utf8'))) modules.set(name, [...(modules.get(name) ?? []), body])
  const guarded = (body, seen = new Set()) => {
    if (GUARDS.some((g) => body.includes(g))) return true
    return [...body.matchAll(/\b(\w+)\b/g)].some(([, called]) => !seen.has(called) && modules.has(called) && (seen.add(called), modules.get(called).some((b) => guarded(b, seen))))
  }
  const missing = []
  for (const file of files.filter((f) => /\/(actions\.ts|route\.ts)$/.test(f))) {
    const relative = path.relative(path.dirname(srcDir), file)
    if (EXCEPTIONS.has(relative)) continue
    const text = readFileSync(file, 'utf8')
    const own = functions(text)
    for (const name of exported(text)) if (!EXCEPTIONS.has(`${relative}:${name}`) && !guarded(own.get(name) ?? text.slice(text.indexOf(`export const ${name}`)))) missing.push(`${relative}: ${name}`)
  }
  return missing
}

test('every Server Action and route handler reaches a guard, or is a listed exception', () => {
  assert.deepEqual(unguarded(path.join(root, 'src')), [])
})

test('the scan finds an action without a guard, and one that calls a guarded service', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'akrogon-guards-'))
  try {
    mkdirSync(path.join(dir, 'src/app/x'), { recursive: true }); mkdirSync(path.join(dir, 'src/modules/m'), { recursive: true })
    writeFileSync(path.join(dir, 'src/modules/m/service.ts'), "export async function safe() {\n  await requirePermission('a')\n}\nexport async function unsafe() {\n  return 1\n}\n")
    writeFileSync(path.join(dir, 'src/app/x/actions.ts'), "'use server'\nimport { safe, unsafe } from '../../modules/m/service'\nexport async function good() {\n  await safe()\n}\nexport async function bad() {\n  await unsafe()\n}\nexport async function worse() {\n  return 2\n}\n")
    writeFileSync(path.join(dir, 'src/app/x/route.ts'), 'export async function POST() {\n  return new Response()\n}\n')
    assert.deepEqual(unguarded(path.join(dir, 'src')).sort(), ['src/app/x/actions.ts: bad', 'src/app/x/actions.ts: worse', 'src/app/x/route.ts: POST'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
