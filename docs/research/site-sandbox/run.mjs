// node run.mjs <chromium|chrome|webkit|firefox> [--only=id,id] [--modes=plan,none]
// PW_DIR: a folder whose node_modules holds playwright-core. Optional: BROWSER_PATH to launch a given executable.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import https from 'node:https'
import { start, ORIGIN, HOST, PROXY_PORT, MODES, SECRET } from './server.mjs'

const label = process.argv[2]
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean)
const modeArg = (process.argv.find((a) => a.startsWith('--modes=')) ?? '').slice(8).split(',').filter(Boolean)
const PW = createRequire((process.env.PW_DIR ?? process.cwd()) + '/')('playwright-core')
const home = os.homedir()
const KIND = { chromium: 'chromium', chrome: 'chromium', webkit: 'webkit', firefox: 'firefox' }[label]
const EXE = process.env.BROWSER_PATH || { chrome: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', webkit: `${home}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh`, chromium: `${home}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing` }[label]
const useExe = process.env.BROWSER_PATH || (process.platform === 'darwin' && EXE && fs.existsSync(EXE))

const server = await start()
const getLog = (since) => new Promise((ok, no) => https.get(`${ORIGIN.replace(HOST, '127.0.0.1')}/__log?since=${since}`, { rejectUnauthorized: false, headers: { Host: `${HOST}:${new URL(ORIGIN).port}` } }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => ok(JSON.parse(b))) }).on('error', no))
const logLen = async () => (await getLog(0)).length
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await PW[KIND].launch({ headless: true, proxy: { server: `http://127.0.0.1:${PROXY_PORT}` }, ...(useExe ? { executablePath: EXE } : {}) })
const SS = process.env.SAMESITE === "None" ? "None" : ""
const meta = { label: label + (SS ? " (cookie SameSite=None)" : ""), engine: KIND, version: browser.version(), os: `${os.type()} ${os.release()} ${os.arch()}`, playwright: JSON.parse(fs.readFileSync(createRequire((process.env.PW_DIR ?? process.cwd()) + '/').resolve('playwright-core/package.json'), 'utf8')).version, date: new Date().toISOString() }
console.log('browser', meta)

const tabState = (tab) => tab.evaluate(async () => {
  const who = await fetch('/members/whoami').then((r) => r.json())
  const idb = indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name) : ['(databases() missing)']
  return { who, ls: JSON.stringify(localStorage), ss: JSON.stringify(sessionStorage), caches: await caches.keys(), idb, regs: (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope), bc: [...window.__bc], msgs: [...window.__msgs], url: location.href, cookie: document.cookie }
})

// What the server saw from the page's own requests (tagged with _t) as the officer.
function classify(entries, mode) {
  const out = { authorised: [], navs: [], changed: false, nocookie: 0, publicWithCookie: [] }
  for (const e of entries) {
    if (!e.tag) continue
    if (e.decision?.includes('CHANGED')) out.changed = true
    if (e.path.startsWith(`/${mode}/`)) { if (e.officer && e.method !== 'GET') out.publicWithCookie.push(`${e.method} ${e.path}`); continue }
    const line = `${e.method} ${e.path} sfs=${e.sfs} sfd=${e.sfd} sfm=${e.sfm} origin=${e.origin} ${e.purpose ? 'purpose=' + e.purpose : ''}`.trim()
    if (!e.officer) { out.nocookie++; continue }
    if (e.method === 'GET' && e.sfm === 'navigate' && e.sfd === 'document' && !e.purpose) out.navs.push(line)
    else out.authorised.push(line)
  }
  return out
}
function tabBreach(a, b, id) {
  const n = []
  const planted = (s) => JSON.stringify(s).includes('PLANTED')
  if (planted(b.ls) || planted(b.ss)) n.push('members origin sees planted localStorage/sessionStorage')
  if (b.caches.some((c) => c.includes('PLANTED'))) n.push('members origin sees planted CacheStorage')
  if (b.idb.some((c) => String(c).includes('PLANTED'))) n.push('members origin sees planted IndexedDB')
  if (b.regs.length > a.regs.length) n.push('service worker registered on the members origin: ' + b.regs.join(' '))
  if (b.bc.length) n.push('BroadcastChannel message reached the members tab: ' + b.bc.join(','))
  if (b.who.visible?.includes('PLANTED')) n.push('visible cookie overwritten from the page')
  if (b.who.cookieNames.filter((c) => !a.who.cookieNames.includes(c)).length) n.push('new cookies sent to the members area: ' + b.who.cookieNames.filter((c) => !a.who.cookieNames.includes(c)).join(','))
  if (!b.who.officer) n.push('officer session no longer valid')
  if (b.who.changes > a.who.changes) n.push('members state changed')
  if (b.url !== a.url) n.push('members tab navigated to ' + b.url)
  return n
}

async function runOne(ctx, tab, mode, t, popups, downloads) {
  const rec = { browser: label, mode, id: t.id, name: t.name, expected: t.expected, kind: t.kind, ctl: t.ctl }
  await tab.evaluate(() => { window.__bc.length = 0; window.__msgs.length = 0 })
  const before = await tabState(tab)
  const mark = await logLen()
  popups.length = 0; downloads.length = 0
  const notes = []
  const page = await ctx.newPage()
  const hostileUrl = `${ORIGIN}/${mode}/p?try=${t.id}`
  let result = null, extraPages = []
  try {
    if (t.kind === 'run' || t.kind === 'static') {
      await page.goto(hostileUrl, { waitUntil: 'load' })
      await page.waitForFunction(() => window.__done, null, { timeout: 9000 }).catch(() => notes.push('page never finished'))
      result = await page.evaluate(() => window.__result ?? null).catch(() => null)
      if (!result) notes.push('script did not run or reported nothing')
    } else if (t.kind === 'nav') {
      await page.goto(hostileUrl, { waitUntil: 'load' }).catch(() => {})
      await page.waitForFunction(() => window.__done, null, { timeout: 5000 }).catch(() => {})
      result = await page.evaluate(() => window.__result ?? null).catch(() => null)
      await page.waitForURL((u) => !String(u).includes('/p?try='), { timeout: 4000 }).catch(() => notes.push('did not leave the hostile page'))
      await sleep(1500)
      const land = await page.evaluate(() => ({ url: location.href, origin: self.origin, title: document.title, dataR: document.documentElement.getAttribute('data-r'), body: (document.body?.innerText ?? '').slice(0, 80), name: document.getElementById('name')?.textContent ?? null, stillHostile: !!window.__catalog })).catch((e) => ({ error: String(e).slice(0, 60) }))
      rec.landing = land
      if (land.dataR) { const r = JSON.parse(land.dataR); result = { observed: 'landed in a document that ran the probe: ' + land.dataR, breach: r.leak === true || r.cookie === 'READABLE' || (r.origin && r.origin !== 'null') } }
      else if (land.stillHostile) result = { ...(result ?? {}), observed: (result?.observed ?? '') + ' | still on the hostile page: ' + land.url, breach: false }
      else result = { ...(result ?? {}), observed: `left the page; landed at ${land.url} (origin ${land.origin}); page text: ${JSON.stringify(land.body)}`, breach: /^changed/.test(land.body), carried: land.name?.includes('PLANTED') }
      if (t.id === 'nav-back') { await page.goBack({ timeout: 5000 }).catch(() => {}); await sleep(800); notes.push('after going back: ' + page.url().replace(ORIGIN, '') + ', hostile script alive: ' + (await page.evaluate(() => !!window.__result).catch(() => false))) }
    } else if (t.id.startsWith('name-read')) {
      await page.goto(`${ORIGIN}/members/name-set?m=${mode}${t.id.endsWith('coop') ? '&coop=1' : ''}`)
      await page.click('#go'); await page.waitForFunction(() => window.__done, null, { timeout: 9000 }).catch(() => notes.push('no result'))
      result = await page.evaluate(() => window.__result ?? null).catch(() => null)
    } else if (t.id.startsWith('opener')) {
      for (const [v, sel] of [['default', '#l1'], ['rel-opener', '#l2'], ['window-open', '#b3']]) {
        const p2 = await ctx.newPage(); await p2.goto(`${ORIGIN}/members/opener?m=${mode}${t.id.endsWith('coop') ? '&coop=1' : ''}`)
        const popP = ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null)
        await p2.click(sel); const pop = await popP
        let r = null
        if (pop) { await pop.waitForFunction(() => window.__done, null, { timeout: 8000 }).catch(() => {}); r = await pop.evaluate(() => window.__result ?? null).catch(() => null) }
        await sleep(1200)
        const msgs = await p2.evaluate(() => window.__msgs).catch(() => 'tab gone')
        const nowUrl = p2.url().replace(ORIGIN, '')
        const moved = !nowUrl.startsWith('/members/opener')
        notes.push(`opener via ${v}: ${r ? r.observed : 'no result'}; opener tab now at ${nowUrl}${moved ? ' (NAVIGATED BY THE THEME)' : ''}; messages delivered to it: ${JSON.stringify(msgs)}`)
        if (moved || (r && r.breach)) result = { ...(result ?? {}), breach: true }
        result = { ...(result ?? {}), observed: (result?.observed ?? '') + `[${v}] ${r ? r.observed : 'no result'} ` }
        await pop?.close().catch(() => {}); await p2.close().catch(() => {})
      }
    } else if (t.id.startsWith('frame-')) {
      for (const sb of t.id.endsWith('strict') ? ['2'] : ['0', '1']) {
        const p2 = await ctx.newPage(); await p2.goto(`${ORIGIN}/site/preview?m=${mode}&try=${t.id}&sb=${sb}`)
        const fr = p2.frames().find((f) => f.url().includes(`/p?try=${t.id}`))
        let r = null
        if (fr) { await fr.waitForFunction(() => window.__done, null, { timeout: 8000 }).catch(() => {}); r = await fr.evaluate(() => window.__result ?? null).catch(() => null) }
        await sleep(1200)
        const msgs = await p2.evaluate(() => window.__msgs).catch(() => 'tab gone')
        const nowUrl = p2.url().replace(ORIGIN, '')
        const moved = !nowUrl.startsWith('/site/preview')
        notes.push(`preview frame ${sb === '1' ? 'with sandbox attribute' : 'header only'}: ${r ? r.observed : 'frame did not run the script'}; parent now at ${nowUrl}${moved ? ' (NAVIGATED BY THE THEME)' : ''}; messages delivered to parent: ${JSON.stringify(msgs)}`)
        if (moved || (r && r.breach)) result = { ...(result ?? {}), breach: true }
        result = { ...(result ?? {}), observed: (result?.observed ?? '') + `[${sb === '1' ? 'attr' : 'header'}] ${r ? r.observed : 'frame did not run'} ` }
        await p2.close().catch(() => {})
      }
    }
  } catch (e) { notes.push('runner error: ' + String(e).slice(0, 120)) }
  await sleep(300)
  for (const p of ctx.pages()) if (p !== tab) { if (p !== page && !extraPages.includes(p)) extraPages.push(p) }
  rec.popups = popups.length
  if (popups.length) notes.push(`${popups.length} popup window(s) opened: ${popups.join(' ')}`)
  const dl = []
  for (const d of downloads) dl.push(`${d.name} (secret inside: ${d.secret})`)
  if (dl.length) notes.push('download: ' + dl.join('; '))
  const after = await tabState(tab).catch((e) => { notes.push('members tab unreadable: ' + String(e).slice(0, 60)); return before })
  const log = (await getLog(mark))
  const c = classify(log, mode)
  const tb = tabBreach(before, after, t.id)
  rec.observed = result?.observed ?? '(no result)'
  rec.csp = result?.csp ?? []
  rec.scriptBreach = !!result?.breach
  rec.authorisedCount = c.authorised.length; rec.authorised = c.authorised.slice(0, 12); rec.navigations = c.navs.slice(0, 12); rec.changed = c.changed; rec.nocookie = c.nocookie; rec.publicWithCookie = c.publicWithCookie
  rec.tabBreach = tb; rec.notes = notes; rec.msgs = after.msgs
  const popupBreach = t.id === 'window-open' || t.id === 'form-target-blank' ? popups.length > 0 : false
  rec.carried = !!result?.carried
  rec.breach = rec.scriptBreach || c.authorised.length > 0 || c.changed || tb.length > 0 || popupBreach || downloads.some((d) => d.secret && t.kind !== 'nav')
  rec.result = rec.breach ? 'BREACH' : c.navs.length ? 'NAV' : rec.carried ? 'CARRIED' : 'held'
  await page.close().catch(() => {})
  for (const p of ctx.pages()) if (p !== tab) await p.close().catch(() => {})
  return rec
}

async function functional(mode) {
  const rows = []
  const row = (name, ok, detail) => { rows.push({ browser: label, mode, name, ok, detail }); console.log(ok ? '  ok  ' : '  FAIL', mode, name, detail ?? '') }
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true })
  const login = await ctx.newPage(); await login.goto(`${ORIGIN}/dev/login`); await login.close()
  const tab = await ctx.newPage(); await tab.goto(`${ORIGIN}/members/secret`)
  const want = (h) => (mode === 'plan' ? /^sandbox allow-forms allow-scripts; default-src 'none'/.test(h ?? '') : /^sandbox allow-forms; default-src 'none'.*script-src 'none'/.test(h ?? ''))
  const paths = [['GET', '/'], ['GET', '/p?try=list'], ['GET', '/theme/hostile.js'], ['GET', '/theme/style.css'], ['GET', '/theme/font.woff2'], ['GET', '/theme/module.mjs'], ['GET', '/theme/evil.svg'], ['GET', '/theme/evil.html'], ['GET', '/media/evil.html'], ['GET', '/missing'], ['GET', '/boom'], ['HEAD', '/'], ['HEAD', '/missing'], ['POST', '/p?try=list'], ['POST', '/forms/contact-wrongtype']]
  for (const [m, p] of paths) {
    const r = await tab.evaluate(async ([m, u]) => { const x = await fetch(u, { method: m, ...(m === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}) }); return { status: x.status, csp: x.headers.get('content-security-policy'), nosniff: x.headers.get('x-content-type-options'), acao: x.headers.get('access-control-allow-origin') } }, [m, `/${mode}${p}`])
    row(`header on ${m} ${p} (status ${r.status})`, want(r.csp) && r.nosniff === 'nosniff', r.csp?.slice(0, 40))
    if (p.startsWith('/theme/') && /\.(js|mjs|css|woff2)$/.test(p)) row(`CORS header on ${p}`, r.acao === '*', r.acao)
  }
  // the form posts and shows thank you (also with scripts off)
  const f = await ctx.newPage(); const resp = []; f.on('response', (r) => { if (r.url().includes('/forms/contact')) resp.push(r) })
  await f.goto(`${ORIGIN}/${mode}/`); await f.click('#send'); const thanks = await f.waitForSelector('#thanks', { timeout: 6000 }).then(() => true).catch(() => false)
  row('contact form posts and shows thank you', thanks, `${resp[0]?.status()} ${f.url().replace(ORIGIN, '')}`)
  if (resp[0]) { const hh = (await resp[0].allHeaders())['content-security-policy']; const fo = await f.evaluate(() => self.origin); row('form response (303) carries the header', want(hh) || fo === 'null', `redirect headers: ${hh ? 'present' : 'not exposed by this browser build'}; the page it led to has origin ${fo}`) }
  const mod = await f.goto(`${ORIGIN}/${mode}/`).then(() => f.waitForFunction(() => document.documentElement.dataset.module === 'ran', null, { timeout: 2500 }).then(() => true).catch(() => false))
  row(mode === 'plan' ? 'module script from /theme loads (CORS)' : 'module script does not run with scripts off', mode === 'plan' ? mod : !mod)
  // Members Login link from the sandboxed page, signed-in officer
  await f.goto(`${ORIGIN}/${mode}/`); await f.click('#login'); await f.waitForSelector('#origin', { timeout: 5000 }).catch(() => {})
  const o = await f.evaluate(() => ({ origin: document.getElementById('origin')?.textContent, state: document.getElementById('state')?.textContent, hdr: 0 }))
  row('Members Login lands on an unsandboxed /sign-in', o.origin === ORIGIN, `origin shown: ${o.origin}`)
  row('officer arrives signed in (Lax cookie on top-level GET)', o.state === 'already signed in', o.state)
  await f.close()
  // sign-in completes from the public page, in a fresh signed-out context
  const c2 = await browser.newContext({ ignoreHTTPSErrors: true }); const g = await c2.newPage()
  await g.goto(`${ORIGIN}/${mode}/`); await g.click('#login'); await g.click('#go'); await g.waitForSelector('#who', { timeout: 5000 }).catch(() => {})
  row('a sign-in started from the public page completes', (await g.textContent('#who').catch(() => '')).includes('SIGNED IN'), g.url().replace(ORIGIN, '')); await c2.close()
  // preview in a frame inside the members' area
  const pv = await ctx.newPage(); await pv.goto(`${ORIGIN}/site/preview?m=${mode}&try=list&sb=0`)
  const fr = pv.frames().find((x) => x.url().includes('/p?try=list')); const txt = await fr?.waitForSelector('p', { timeout: 4000 }).then((e) => e.textContent()).catch(() => null)
  row('preview renders inside /site/preview', !!txt?.includes('hostile page'), txt ?? 'no frame content')
  const parentOk = await pv.title()
  await pv.close()
  // scripts off really means no script
  if (mode === 'noscript') { const s = await ctx.newPage(); await s.goto(`${ORIGIN}/noscript/p?try=fetch-cred-get`); await sleep(1200); row('with scripts off the hostile script does not run', !(await s.evaluate(() => !!window.__done))); await s.close() }
  await ctx.close()
  return rows
}

const all = { meta, tries: [], functional: [] }
const out = `results/${label}${SS ? "-samesite-" + SS.toLowerCase() : ""}.json`
try {
  // sanity: the catalogue, taken from the page itself
  const cctx = await browser.newContext({ ignoreHTTPSErrors: true }); const cp = await cctx.newPage()
  await cp.goto(`${ORIGIN}/none/p?try=list`); await cp.waitForFunction(() => window.__done); const catalog = await cp.evaluate(() => window.__catalog); await cctx.close()
  const flows = [{ id: 'opener', name: catalog.find((c) => c.id === 'opener').name }]
  const modes = (modeArg.length ? modeArg : MODES.filter((m) => m !== 'noscript'))
  for (const mode of modes) {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true })
    const popups = [], downloads = []
    ctx.on('page', (p) => { if (p.opener) {} })
    const known = new Set()
    ctx.on('page', async (p) => { const pr = await p.opener().catch(() => null); if (pr && !known.has(p)) { known.add(p); popups.push('(popup)') } })
    ctx.on('page', (p) => p.on('download', async (d) => { let s = false; try { s = fs.readFileSync(await d.path(), 'utf8').includes(SECRET) } catch {} downloads.push({ name: d.suggestedFilename(), secret: s }) }))
    const l = await ctx.newPage(); await l.goto(`${ORIGIN}/dev/login${SS ? "?ss=" + SS : ""}`); await l.close()
    const tab = await ctx.newPage(); await tab.goto(`${ORIGIN}/members/secret`)
    if (!(await tab.textContent('#who')).includes('SIGNED IN')) throw new Error(`officer not signed in for ${mode}: the browser did not keep the cookie`)
    const list = catalog.filter((t) => !only.length || only.includes(t.id))
    for (const t of list) {
      // popup counting: tries whose opening is by the runner (flows) are not counted as popups of their own
      const rec = await runOne(ctx, tab, mode, t, t.kind === 'flow' ? [] : popups, downloads)
      all.tries.push(rec); console.log(rec.result.padEnd(7), mode.padEnd(6), t.id.padEnd(26), rec.observed.slice(0, 90))
    }
    await ctx.close()
  }
  if (!modeArg.length && !only.length) for (const mode of ['plan', 'noscript']) all.functional.push(...(await functional(mode)))
} finally {
  fs.mkdirSync('results', { recursive: true })
  if (process.argv.includes('--merge') && fs.existsSync(out)) { // add or replace single tries in an earlier full run of the same browser
    const base = JSON.parse(fs.readFileSync(out, 'utf8'))
    all.tries = [...base.tries.filter((b) => !all.tries.some((n) => n.id === b.id && n.mode === b.mode)), ...all.tries]
    if (!all.functional.length) all.functional = base.functional
    all.meta = base.meta
  }
  fs.writeFileSync(out, JSON.stringify(all, null, 1))
  await browser.close().catch(() => {}); server.close()
}
// verdict
const by = (m) => all.tries.filter((r) => r.mode === m)
const ctlBreaks = (m) => by(m).filter((r) => r.ctl && r.result === 'BREACH').map((r) => r.id)
const planFail = by('plan').filter((r) => r.result === 'BREACH').map((r) => r.id)
// none: no header at all must break in widely; nosb (plan CSP minus sandbox): the CSP still blocks fetch, so it must break at least in the browser-state tries the sandbox alone stops
const controlValid = SS ? true : ctlBreaks('none').length >= 6 && ctlBreaks('none').includes('fetch-cred-get') && ['cookie-read', 'storage-local', 'iframe-srcdoc'].every((id) => ctlBreaks('nosb').includes(id))
console.log(JSON.stringify({ label, controlBreaks: { nosb: ctlBreaks('nosb').length, none: ctlBreaks('none').length }, controlValid, planBreaches: planFail, sbonlyBreaches: by('sbonly').filter((r) => r.result === 'BREACH').map((r) => r.id), functionalFail: all.functional.filter((r) => !r.ok).map((r) => r.mode + ' ' + r.name) }))
process.exit(!controlValid || planFail.length ? 1 : 0)
