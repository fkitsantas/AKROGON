// node --test docs/research/wordpress-import/convert.test.mjs   (invented markup only; no theme file is read)
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assetFile, parseBlocks, clean, patternToMarkup, convertTheme, checkTheme } from './convert.mjs'

test('nested blocks of the same name close in order', () => {
  const { nodes, errors } = parseBlocks('<!-- wp:group {"a":1} --><div><!-- wp:group --><p>in</p><!-- /wp:group --></div><!-- /wp:group -->')
  assert.deepEqual(errors, [])
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].attrs.a, 1)
  assert.equal(nodes[0].children.find((c) => c.type === 'block').children[0].text, '<p>in</p>')
})

test('self-closing, namespaced and unknown blocks', () => {
  const { nodes } = parseBlocks('<!-- wp:site-title {"level":0} /--><!-- wp:acme/gizmo /-->')
  assert.equal(nodes[0].name, 'core/site-title')
  assert.equal(nodes[0].children.length, 0)
  assert.equal(nodes[1].name, 'acme/gizmo')
})

test('unbalanced closer and unclosed opener are reported, not thrown', () => {
  assert.match(parseBlocks('<!-- /wp:group -->').errors[0], /unbalanced closer/)
  assert.match(parseBlocks('<!-- wp:group --><p>x</p>').errors[0], /unclosed/)
  assert.match(parseBlocks('<!-- wp:group {bad} /-->').errors[0], /bad JSON/)
})

test('clean removes scripts, handlers and outside loads, and defuses Liquid', () => {
  const seen = []
  const out = clean('<script>x()</script><img src="https://x.test/a.png"><img src="a.png"><p onclick="x()" style="background:url(https://x.test/b.png)">{{ a }} {% b %}</p>', (m) => seen.push(m))
  assert.ok(!out.includes('<script'))
  assert.ok(!out.includes('x.test'))
  assert.ok(out.includes('<img src="a.png">'))
  assert.ok(!out.includes('onclick'))
  assert.ok(!out.includes('{{') && !out.includes('{%'))
  assert.ok(seen.length >= 4)
})

test('pattern PHP is never kept: strings read, other expressions dropped and counted', () => {
  let dropped = 0
  const php = "<?php\n/** Slug: t/x */\n?>\n<!-- wp:paragraph --><p><?php echo esc_html__( 'Hello', 'd' ); ?> <?php echo evil(); ?></p><!-- /wp:paragraph -->\n<?php trailing(); ?>"
  const out = patternToMarkup(php, () => dropped++)
  assert.ok(out.includes('Hello'))
  assert.ok(!out.includes('<?php') && !out.includes('evil'))
  assert.equal(dropped, 1)
})

test('a tiny theme converts and maps dynamic blocks; patterns are unmapped in the strict run', () => {
  const theme = {
    dir: '/nowhere', json: { settings: { color: { palette: [{ slug: 'a', color: '#123456' }] } }, styles: {} }, styleCss: '', patterns: {},
    parts: { header: '<!-- wp:site-title /--><!-- wp:navigation /-->' },
    templates: {
      page: '<!-- wp:template-part {"slug":"header","tagName":"header"} /--><!-- wp:post-title /--><!-- wp:post-content /--><!-- wp:pattern {"slug":"t/p"} /-->',
      404: '<!-- wp:acme/gizmo /-->',
    },
  }
  const r = convertTheme(theme)
  assert.match(r.files['templates/page.liquid'], /\{% include 'parts\/header' %\}/)
  assert.match(r.files['parts/header.liquid'], /\{\{ site\.name \}\}/)
  assert.match(r.files['assets/theme.css'], /--wp--preset--color--a:#123456/)
  assert.deepEqual(r.report.unmapped.page.map((u) => u.block), ['core/pattern'])
  assert.deepEqual(r.report.unmapped[404].map((u) => u.block), ['acme/gizmo'])
})

test('the theme check refuses what the plan refuses', () => {
  const problems = checkTheme({ 'a.svg': 10, 'b.woff2': 400 * 1024, 'c.liquid': 300 * 1024 })
  assert.equal(problems.length, 3)
})

test('a theme cannot name a file outside itself, by dots, an absolute path, a link or another kind of file', () => {
  const base = mkdtempSync(join(tmpdir(), 'wp-asset-')), dir = join(base, 'theme')
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true })
    for (const f of ['secret.png', 'theme/assets/ok.png', 'theme/assets/run.php']) writeFileSync(join(base, f), 'x')
    symlinkSync(join(base, 'secret.png'), join(dir, 'assets/link.png'))
    assert.ok(assetFile(dir, 'assets/ok.png'))
    for (const name of ['assets/../../secret.png', '../secret.png', join(base, 'secret.png'), 'assets/link.png', 'assets/run.php', 'assets/none.png']) assert.equal(assetFile(dir, name), null, name)
  } finally { rmSync(base, { recursive: true }) }
})
