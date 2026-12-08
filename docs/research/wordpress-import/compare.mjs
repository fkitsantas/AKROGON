// Builds wp-shots/compare.html from the screenshots. usage: node compare.mjs <wp-shots-dir> <theme>...
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [shots, ...themes] = process.argv.slice(2)
const KINDS = ['home', 'page', 'news', 'event', 'contact', '404']
const img = (src, w) => `<a href="${src}"><img src="${src}" width="${w}" loading="lazy"></a>`
const sections = themes.map((t) => `
<section><h2>${t}</h2>
<p class="n">Left: the theme's own screenshot.png (a demo page built from patterns, not the bare templates). Then, for the six page kinds of the sample lodge: converted with pattern files read as text (variant B, 1280 and 390 px), and converted strictly (variant A: patterns not carried over, 1280 px).</p>
<div class="row"><figure>${img(`${t}/original.png`, 360)}<figcaption>original screenshot.png</figcaption></figure></div>
<table><tr><th>page</th><th>B: patterns read, 1280</th><th>B: 390</th><th>A: strict, 1280</th></tr>
${KINDS.map((k) => `<tr><td>${k}</td><td>${img(`${t}/patterns/${k}-1280.png`, 420)}</td><td>${img(`${t}/patterns/${k}-390.png`, 130)}</td><td>${img(`${t}/strict/${k}-1280.png`, 300)}</td></tr>`).join('\n')}
</table></section>`).join('\n')
writeFileSync(join(shots, 'compare.html'), `<!doctype html><meta charset="utf-8"><title>WordPress block theme conversion, issue 70</title>
<style>body{font:14px system-ui;margin:20px;max-width:1500px}img{border:1px solid #bbb;vertical-align:top}td,th{padding:6px;vertical-align:top;border-bottom:1px solid #ddd;text-align:left}.n{max-width:70ch;color:#444}h2{margin-top:48px;border-top:3px solid #333;padding-top:12px}figure{margin:0}</style>
<h1>Converted WordPress block themes, sample lodge "Hollow Oak Lodge No. 9999" (invented)</h1>
<p class="n">Click an image for full size. Variant A follows the rule that PHP patterns are never carried over; B reads pattern files as plain text and keeps only their block markup (a deviation for the owner to rule on). Demo text inside patterns (company names, "Powered by WordPress") comes from the theme, not from the sample.</p>
${sections}`)
