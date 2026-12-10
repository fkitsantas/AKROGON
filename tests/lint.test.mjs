// Proves each project lint rule rejects a bad file, and that the real source passes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpFolder } from './support/tmp.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const oxlint = join(root, 'node_modules', '.bin', 'oxlint')
const run = (cwd, ...args) => spawnSync(oxlint, ['--deny-warnings', '--format=default', ...args], { cwd, encoding: 'utf8' })

test('the real source passes the linter', () => {
  const r = run(root, 'src', 'tests', 'scripts', 'launcher')
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

const bad = {
  'redirect() in an action': ['src/app/x/actions.ts', "import { redirect } from 'next/navigation'\nexport const a = redirect\n", /redirect/],
  'permanentRedirect': ['src/modules/m/a.ts', "import { permanentRedirect } from 'next/navigation'\nexport const a = permanentRedirect\n", /permanentRedirect/],
  'platform importing modules': ['src/platform/a.ts', "import { x } from '../modules/m/service'\nexport const a = x\n", /must not import/],
  'platform importing app': ['src/platform/db/a.ts', "import { x } from '../../app/page'\nexport const a = x\n", /must not import/],
  'modules importing app': ['src/modules/m/a.ts', "import { x } from '../../app/page'\nexport const a = x\n", /must not import/],
  'driver outside platform (app)': ['src/app/a.ts', "import pg from 'pg'\nexport const a = pg\n", /drivers live only/],
  'driver outside platform (module)': ['src/modules/m/a.ts', "import { MikroORM } from '@mikro-orm/postgresql'\nexport const a = MikroORM\n", /drivers live only/],
  'a module opening its own transaction': ['src/modules/m/a.ts', "import { transaction } from '../../platform/db'\nexport const a = transaction\n", /audited\(\)/],
  'the files tables read outside the files module (app)': ['src/app/a.ts', "import { File } from '../modules/files/entities'\nexport const a = File\n", /Only src\/modules\/files/],
  'the files tables read outside the files module (module)': ['src/modules/m/a.ts', "import { File } from '../files/entities'\nexport const a = File\n", /Only src\/modules\/files/],
  'public site importing a private module': ['src/app/(public)/a.ts', "import { x } from '../../modules/finance/service'\nexport const a = x\n", /Public website/],
}

for (const [name, [file, code, message]] of Object.entries(bad)) {
  test(`rejects ${name}`, () => {
    const dir = tmpFolder('akrogon-lint-')
    try {
      copyFileSync(join(root, '.oxlintrc.json'), join(dir, '.oxlintrc.json'))
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), code)
      const r = run(dir)
      assert.notEqual(r.status, 0, 'expected a lint failure')
      assert.match(r.stdout + r.stderr, message)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

test('public site may import the cms module', () => {
  const dir = tmpFolder('akrogon-lint-')
  try {
    copyFileSync(join(root, '.oxlintrc.json'), join(dir, '.oxlintrc.json'))
    mkdirSync(join(dir, 'src/app/(public)'), { recursive: true })
    writeFileSync(join(dir, 'src/app/(public)/a.ts'), "import { x } from '../../modules/cms/service'\nexport const a = x\n")
    const r = run(dir)
    assert.equal(r.status, 0, r.stdout + r.stderr)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
