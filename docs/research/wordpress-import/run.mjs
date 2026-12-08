// Converts one downloaded theme, renders the six page kinds with invented content, writes results to a scratch folder.
// usage: node run.mjs <liquidjs-dir> <theme-dir> <out-dir>   (theme-dir holds theme.json; nothing in it is executed)
import { writeFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadTheme, convertTheme, writeTheme, checkTheme } from './convert.mjs'
import { SITE, PAGES, NEWS } from './sample.mjs'

const [liquidDir, themeDir, outRoot] = process.argv.slice(2)
const { Liquid } = await import(pathToFileURL(join(liquidDir, 'dist/liquid.node.mjs')).href)

class Safe { constructor(h) { this.html = h } }
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const KINDS = ['home', 'page', 'news', 'event', 'contact', '404']
const name = basename(themeDir)
const theme = loadTheme(themeDir)
const summary = { theme: name, variants: {} }

for (const [variant, patterns] of [['strict', false], ['patterns', true]]) {
  // conversion time is measured alone (parse + generate + CSS), best of 5 runs
  let result
  const times = []
  for (let i = 0; i < 5; i++) { result = convertTheme(theme, { patterns }); times.push(result.ms) }
  const out = join(outRoot, variant)
  const files = writeTheme(theme, result, out, { patterns })
  const problems = checkTheme(files)
  const liquid = new Liquid({ templates: Object.fromEntries(Object.entries(result.files).filter(([p]) => p.endsWith('.liquid'))), extname: '.liquid', outputEscape: (v) => (v instanceof Safe ? v.html : esc(v)), ownPropertyOnly: true, strictFilters: true, strictVariables: false, timezoneOffset: 0, renderLimit: 2000, memoryLimit: 64e6 })
  const pagesDir = join(out, 'pages')
  mkdirSync(pagesDir, { recursive: true })
  const rendered = {}
  for (const kind of KINDS) {
    const p = PAGES[kind]
    const ctx = JSON.parse(JSON.stringify({ site: SITE, news: NEWS, events: [], page: { ...p, body: '' } }))
    ctx.page.body = new Safe(p.body)
    let html
    try {
      html = await liquid.renderFile(`templates/${kind}`, ctx)
      rendered[kind] = 'ok'
    } catch (e) { html = `<p>render failed</p>`; rendered[kind] = `FAILED ${e.message}`.slice(0, 120) }
    const bad = [...html.matchAll(/\b(?:src|href|action)="(https?:)?\/\/[^"]*"|url\(\s*['"]?(https?:)?\/\//g)].filter((m) => !/^href=/.test(m[0]))
    if (bad.length) rendered[kind] += ` OUTSIDE-LOAD x${bad.length}`
    const doc = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.title)}</title><link rel="stylesheet" href="../assets/theme.css"></head><body>${html}</body></html>`
    writeFileSync(join(pagesDir, `${kind}.html`), doc)
  }
  const used = new Set()
  for (const t of [...Object.values(result.files)]) for (const m of t.matchAll(/var\((--wp--preset--[\w-]+)/g)) used.add(m[1])
  const undef = [...used].filter((u) => !result.report.cssDefined.has(u))
  const r = result.report
  const per = Object.fromEntries(KINDS.map((k) => [k, r.unmapped[k].map((u) => u.block)]))
  const v = { patterns, mapping: result.mapping, rendered, unmapped: per, unmappedCounts: Object.fromEntries(KINDS.map((k) => [k, per[k].length])), notes: r.notes, external: r.external, phpDropped: r.phpDropped, errors: r.errors, undefinedVars: undef, check: problems, msMedian: times.sort((a, b) => a - b)[2], msAll: times.map((t) => +t.toFixed(1)), fileCount: Object.keys(files).length, bytes: Object.values(files).reduce((a, b) => a + b, 0) }
  summary.variants[variant] = v
}
mkdirSync(outRoot, { recursive: true })
writeFileSync(join(outRoot, 'report.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify({ theme: name, ...Object.fromEntries(Object.entries(summary.variants).map(([k, v]) => [k, { ms: +v.msMedian.toFixed(1), unmapped: v.unmappedCounts, rendered: Object.values(v.rendered).filter((x) => x === 'ok').length, check: v.check.length, ext: v.external.length }])) }))
