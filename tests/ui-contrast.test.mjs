// The contrast of the approved look, calculated from the tokens in src/app/_ui/ui.css (WCAG 2.2: 4.5 for text, 3 for large text and controls), light and
// dark, in the worst place the surface can be. Needs no database and no browser. Set SHOW_CONTRAST=1 to print every number.
//
// The worst place under a surface is the floor at its darkest and lightest: the page colour, and each tile of the pavement at the floor's strength.
// Glass is the floor seen through saturate(1.7) and brightness(1.08) (the blur only mixes the same colours), with the tint over it. A sheet is the tint
// over the floor. The mask that fades the pavement at the top is ignored: it can only make the floor plainer, so the full strength is the worst case.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = readFileSync(new URL('../src/app/_ui/ui.css', import.meta.url), 'utf8')
const block = (text) => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*([^;}]+)/g)].map(([, name, value]) => [name, value.trim()]))
const light = block(css.match(/:root\{([^}]*)\}/)[1])
const dark = { ...light, ...block(css.match(/@media \(prefers-color-scheme:dark\)\{:root\{([^}]*)\}/)[1]) }

const rgba = (hex) => {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).concat(full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1)
}
const over = (top, under) => { const a = top[3] ?? 1; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)) }
const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const clamp = (v) => Math.min(255, Math.max(0, v))
const saturate = (c, s) => {
  const [r, g, b] = c
  return [(0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b, (0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b, (0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b].map(clamp)
}
const gain = (c) => saturate(c, 1.7).map((v) => clamp(v * 1.08))

function surfaces(t, name) {
  const page = rgba(t.page), strength = Number(t.floor)
  const tile = (token) => over([...rgba(t[token]).slice(0, 3), strength], page)
  const floors = [page, tile('tile-a'), tile('tile-b')]
  // The highlight at the top right is the lightest the floor gets (light: white at 70 %; dark: a lighter blue at 50 %).
  const highlight = name === 'light' ? [255, 255, 255, 0.7] : [0x2b, 0x56, 0x8f, 0.5]
  floors.push(over(highlight, floors[2]))
  return {
    floor: floors,
    glass: floors.map((f) => over(rgba(t.glass), gain(f))),
    sheet: floors.map((f) => over(rgba(t.sheet), f)),
    solid: [rgba(t['glass-solid'])],
    field: [rgba(t.field)],
  }
}

const rows = []
for (const [name, t] of [['light', light], ['dark', dark]]) {
  const s = surfaces(t, name)
  const color = (token) => rgba(t[token])
  const check = (what, fg, on, needs) => {
    const worst = Math.min(...s[on].map((bg) => ratio(over(fg, bg), bg)))
    rows.push({ mode: name, what, on, ratio: Math.round(worst * 100) / 100, needs })
  }
  for (const on of ['glass', 'sheet', 'solid']) {
    for (const token of ['ink', 'muted', 'link']) check(`${token} text`, color(token), on, 4.5)
    check('border of a control (line-strong)', color('line-strong'), on, 3)
    check('focus ring (ink)', color('ink'), on, 3)
  }
  for (const token of ['danger', 'ok', 'warn', 'info']) check(`${token} text`, color(token), 'sheet', 4.5)
  // Straight on the form panel (glass over the darkest tile) danger, ok and warn text is under 4.5 in light (3.98, 3.66, 3.8, measured by this test), so the text that
  // can stand there, the error under a box and a done message, has a sheet ground of its own (asserted below); the pairs on the sheet and on the solid panel are above.
  for (const token of ['danger', 'ok', 'warn']) check(`${token} text on the solid panel (reduced transparency)`, color(token), 'solid', 4.5)
  check('ink text in a field', color('ink'), 'field', 4.5)
  check('muted placeholder in a field', color('muted'), 'field', 4.5)
  check('border of a control on a field', color('line-strong'), 'field', 3)
  check('danger text in a field', color('danger'), 'field', 4.5)
  // The sign-in card: the digits and the placeholder of the code box, the quiet links (and their waiting colour), the countdown, the tick mark.
  check('code box digits (ink on the field)', color('ink'), 'field', 4.5)
  check('code box placeholder (muted on the field)', color('muted'), 'field', 4.5)
  for (const on of ['glass', 'solid']) {
    check('quiet link', color('link'), on, 4.5)
    check('countdown and waiting link (muted)', color('muted'), on, 4.5)
  }
  rows.push({ mode: name, what: 'tick mark (on-accent on accent)', on: 'accent', ratio: Math.round(ratio(rgba(t['on-accent']), rgba(t.accent)) * 100) / 100, needs: 4.5 })
  // Text straight on the floor is only the h1 and the name of Akrogon, both large and bold (3).
  check('h1 on the floor', color('ink'), 'floor', 3)
  // A button: its label on the accent, at the lightest the shine can make it (white at 18 % over the accent).
  const accent = rgba(t.accent), shine = over([255, 255, 255, 0.18], accent)
  for (const [what, bg] of [['button label on the accent', accent], ['button label on the lit top of the accent', shine]]) rows.push({ mode: name, what, on: 'button', ratio: Math.round(ratio(rgba(t['on-accent']), bg) * 100) / 100, needs: 4.5 })
  // The menu's current page: its label on the accent, and the accent against the glass beside it (a shape, 3).
  check('current menu item (accent against glass)', color('accent'), 'glass', 3)
}

test('every pair of colours passes in the worst place, light and dark', () => {
  if (process.env.SHOW_CONTRAST) console.table(rows)
  const failing = rows.filter((r) => r.ratio < r.needs)
  assert.deepEqual(failing, [], 'these pairs are below their threshold')
  assert.ok(rows.length > 40, 'the checks ran')
})

test('the sign-in card uses those colours and nothing weaker', () => {
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.[\]=:]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? ''
  assert.doesNotMatch(rule('.field input.codebox::placeholder'), /opacity:\s*0?\.[0-9]/, 'the placeholder is not faded: its contrast is the muted token')
  assert.match(rule('button.link[aria-disabled=true]'), /color:var\(--muted\)/, 'a link that must wait is muted, nothing paler')
  assert.match(rule('.tickmark'), /background:var\(--accent\);color:var\(--on-accent\)/, 'the tick is on the accent')
  assert.match(rule('button.link'), /color:var\(--link\)/)
  assert.match(rule('.field input.codebox'), /font-size:min\(2rem,11cqi\)/, 'the digits are large: the rule names the element, or the general input rule (font:inherit) wins')
  assert.match(rule('.signin .state.quiet'), /color:var\(--muted\)/)
  for (const selector of ['.error', '.say.ok']) assert.match(rule(selector), /background:var\(--sheet\)/, `${selector} stands on a sheet, not on the glass`)
})

test('the members\' area shows the floor, and no text stands on it', () => {
  assert.doesNotMatch(css, /has\(\.app\)[^{]*\.floor/, 'the floor is not hidden behind the members\' area')
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.[\]=:>,]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? ''
  assert.match(rule('.app .side.glass'), /background:var\(--glass-solid\)/, 'the menu and the bottom bar are opaque')
  assert.match(rule('.main>h1,.main>h2,.main>p,.main>.hi'), /background:var\(--sheet\)/, 'a heading outside a sheet gets one')
  assert.match(css, /\.main>footer\{[^}]*background:var\(--sheet\)/, 'the footer is on a sheet')
  assert.match(css, /--sheet:#ffffff;/, 'the light sheet is opaque')
  assert.match(css, /--sheet:#0c2444;/, 'the dark sheet is opaque')
  assert.match(css, /forced-colors:active\)\{[^\n]*\.floor,/, 'with forced colours the floor is gone')
})
