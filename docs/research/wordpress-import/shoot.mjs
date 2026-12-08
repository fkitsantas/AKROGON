// Screenshots of the rendered pages at 390 and 1280 px. JavaScript is off and every request that is not a local file is refused and counted.
// usage: node shoot.mjs <playwright-core-dir> <wp-shots-dir> <theme> [<theme>...]
import { join } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [pwDir, shots, ...themes] = process.argv.slice(2)
const { chromium } = await import(pathToFileURL(join(pwDir, 'index.mjs')).href)
const exe = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: exe, headless: true }).catch(() => chromium.launch({ headless: true }))
const KINDS = ['home', 'page', 'news', 'event', 'contact', '404']
const refused = {}
try {
  for (const theme of themes) {
    for (const variant of ['strict', 'patterns']) {
      mkdirSync(join(shots, theme, variant), { recursive: true })
      for (const width of [390, 1280]) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled: false })
        await ctx.route('**/*', (route) => {
          if (route.request().url().startsWith('file:')) return route.continue()
          refused[`${theme}/${variant}`] = (refused[`${theme}/${variant}`] || 0) + 1
          return route.abort()
        })
        for (const kind of KINDS) {
          const page = await ctx.newPage()
          await page.goto(pathToFileURL(join(shots, theme, 'out', variant, 'pages', `${kind}.html`)).href)
          await page.screenshot({ path: join(shots, theme, variant, `${kind}-${width}.png`), fullPage: true })
          await page.close()
        }
        await ctx.close()
      }
    }
  }
} finally {
  await browser.close()
}
console.log('refused non-file requests', JSON.stringify(refused))
