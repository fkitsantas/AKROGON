'use client'
import { useLayoutEffect } from 'react'
import { clamp, lensMap, plainClick, step, type Spring } from './liquid-math'

// Liquid movement, after Glisse 1.0 (c) 2026 Kelvin Zhang, MIT: same springs and distances, written again small (licence text in third-party/glisse-LICENSE.txt,
// also in the release). No WebGL. Two things:
//  1. The current item of the menu is a drop of glass: it lifts, bends what is under it (Chromium only: one SVG displacement filter), can be dragged, and settles.
//     The links are real links (Next's Link, so a click is a move to the next page, a full load only without script): on a click or a drop the drop flies to the target at once while
//     the page loads, and the new page starts at rest there. Coming back with the Back button puts it on the current item again.
//  2. A pressed button swells, stretches towards the pointer and springs back, lit where it is touched.
// Without script, with reduced motion and in forced colours nothing of this exists: the menu marks the current item with its own colour (ui.css), and the
// styles that remove that background wait for [data-liquid], which only this file sets. Mounted once in the Shell and once in Solo; it cleans up everything it made.

type Feel = readonly [number, number]
const REST: readonly [Feel, Feel] = [[700, 40], [676, 40]]
const DRAG: readonly [Feel, Feel] = [[2500, 94], [576, 44.2]]
const PRESS = { mouse: { grow: 6, press: [417.6, 29.2], release: [230, 13] }, touch: { grow: 15, press: [515, 27.3], release: [250, 11.8] } } as const
type Live = Spring & { paint: () => void; set: (to: number, now?: boolean, feel?: Feel) => void }
type Pressed = { el: HTMLElement; r: DOMRect; x: number; y: number; feel: (typeof PRESS)['mouse'] | (typeof PRESS)['touch'] }

// Where each drop was when its page went away (the Shell is part of each page, so a move builds a new one). The new drop starts from there and settles
// on the new current item, so a move that arrives while the drop is still flying does not make it jump. shortcut: the speed is not carried, only the place.
const carried = new Map<string, { x: number; y: number; lift: number }>()

function start(moved: boolean): () => void {
  const gone = new AbortController()
  const { signal } = gone
  const undo: Array<() => void> = []
  const chromium = !!(navigator as Navigator & { userAgentData?: { brands: Array<{ brand: string }> } }).userAgentData?.brands.some((b) => b.brand === 'Chromium')

  // ---- springs: one frame loop that runs only while something moves ----
  const moving = new Set<Live>()
  let frame = 0, last = 0
  const tick = (t: number) => {
    const dt = clamp((t - last) / 1000, 0, 0.05)
    last = t; frame = 0
    const paints = new Set<() => void>()
    for (const s of moving) { if (!step(s, dt)) moving.delete(s); paints.add(s.paint) }
    paints.forEach((p) => p())
    if (moving.size) go()
  }
  const go = () => { if (!frame) { if (!moving.size || performance.now() - last > 100) last = performance.now(); frame = requestAnimationFrame(tick) } }
  undo.push(() => { cancelAnimationFrame(frame); frame = 0; moving.clear() })
  const spring = (x: number, k: number, c: number, eps: number, paint: () => void): Live => {
    const s: Live = {
      x, to: x, v: 0, k, c, eps, paint,
      set(to, now, feel) {
        if (feel) [s.k, s.c] = feel
        s.to = to
        if (now) { s.x = to; s.v = 0; moving.delete(s); paint() } else { moving.add(s); go() }
      },
    }
    return s
  }

  // ---- the lens: a map that pushes the picture inwards near the rim, with a little colour split ----
  const NS = 'http://www.w3.org/2000/svg'
  const defs = document.createElementNS(NS, 'svg')
  defs.setAttribute('aria-hidden', 'true'); defs.setAttribute('width', '0'); defs.setAttribute('height', '0'); defs.style.position = 'absolute'
  document.body.append(defs)
  undo.push(() => defs.remove())
  const made = new Map<string, string>()
  const only = { r: '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0', g: '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0', b: '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0' } as const
  const bend = (w: number, h: number, r: number): string | null => {
    const key = `${w}x${h}x${r}`
    const known = made.get(key)
    if (known) return known
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const g = canvas.getContext('2d')
    if (!g) return null
    g.putImageData(new ImageData(lensMap(w, h, r), w, h), 0, 0)
    const id = `lens-${made.size}`
    const pass = (ch: 'r' | 'g' | 'b', scale: number) => `<feDisplacementMap in="SourceGraphic" in2="m" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d${ch}"/><feColorMatrix in="d${ch}" values="${only[ch]} 0 0 0 1 0" result="${ch}"/>`
    // The map is a data: image, so a Content-Security-Policy that allows images from data: is enough; the site sends none today.
    defs.insertAdjacentHTML('beforeend', `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${canvas.toDataURL()}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>${pass('r', 15)}${pass('g', 16)}${pass('b', 17)}<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen"/></filter>`)
    made.set(key, id)
    return id
  }

  // ---- 1. the drop ----
  const inBox = (a: Element) => !a.closest('.more-box')
  const drop = (box: HTMLElement) => {
    const lens = document.createElement('span')
    lens.className = 'lens'; lens.setAttribute('aria-hidden', 'true')
    box.prepend(lens); box.setAttribute('data-liquid', '')
    const items = () => [...box.querySelectorAll<HTMLElement>('a,summary,button')].filter((a) => inBox(a) && a.offsetParent)
    const chosen = () => items().find((a) => a.matches('[aria-current],[aria-pressed=true]'))
    const carry = moved ? carried.get(box.className) : undefined
    const origin = chosen() // what the server drew as current: the Back button puts it there again
    const at = (a: HTMLElement) => { const b = box.getBoundingClientRect(), r = a.getBoundingClientRect(); return { x: r.left - b.left - box.clientLeft, y: r.top - b.top - box.clientTop, w: r.width, h: r.height } }
    let size = { w: 0, h: 0 }, hold: { id: number; cx: number; cy: number; x: number; y: number; moved: boolean } | null = null, shown = false, eat = false, flight = false
    const paint = () => {
      if (!size.w) return
      const l = lift.x, far = Math.hypot(x.x - x.to, y.x - y.to)
      if (flight && far < 14) { flight = false; lift.set(0, false, REST[1]) }
      const pull = (v: number) => Math.min(0.2, Math.abs(v) / 7000)
      const sx = (1 + (14 / size.w) * l) * (1 + pull(x.v) - pull(y.v) * 0.4), sy = (1 + (12 / size.h) * l) * (1 + pull(y.v) - pull(x.v) * 0.4)
      lens.style.transform = `translate(${x.x}px,${y.x}px) scale(${sx},${sy})`
      lens.style.setProperty('--l', clamp(l, 0, 1).toFixed(3))
      box.toggleAttribute('data-over', l > 0.4); box.toggleAttribute('data-away', l > 0.4 || far > 10)
    }
    const x = spring(0, REST[0][0], REST[0][1], 0.05, paint), y = spring(0, REST[0][0], REST[0][1], 0.05, paint), lift = spring(0, REST[1][0], REST[1][1], 0.002, paint)
    const dress = (a: HTMLElement) => {
      const p = at(a), cs = getComputedStyle(a)
      size = p; lens.style.width = `${p.w}px`; lens.style.height = `${p.h}px`; lens.style.borderRadius = cs.borderRadius
      lens.style.setProperty('--fill', cs.getPropertyValue('--accent'))
      if (chromium) {
        const w = Math.round(p.w), h = Math.round(p.h), id = w > 0 && h > 0 ? bend(w, h, Math.round(Math.min(parseFloat(cs.borderTopLeftRadius) || 0, h / 2, w / 2))) : null
        if (id) lens.style.setProperty('--bend', `url(#${id})`)
      }
      return p
    }
    const settle = (now?: boolean) => {
      if (hold) return
      const a = chosen()
      lens.toggleAttribute('data-none', !a)
      if (!a) { shown = false; lift.set(0, true); return }
      const p = dress(a), jump = now || !shown
      shown = true
      if (!jump && Math.hypot(p.x - x.x, p.y - y.x) > 14) { flight = true; lift.set(1, false, REST[1]) } else lift.set(0, jump, REST[1])
      x.set(p.x, jump, REST[0]); y.set(p.y, jump, REST[0])
    }
    const near = (e: PointerEvent) => {
      const all = items(), d = (a: HTMLElement) => { const r = a.getBoundingClientRect(); return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) }
      return all.reduce((m, a) => (d(a) < d(m) ? a : m), all[0]!)
    }
    const follow = (e: PointerEvent) => {
      if (!hold) return
      const all = items().map(at), xs = all.map((p) => p.x), ys = all.map((p) => p.y)
      x.set(clamp(hold.x + e.clientX - hold.cx, Math.min(...xs), Math.max(...xs)), false, DRAG[0]); y.set(clamp(hold.y + e.clientY - hold.cy, Math.min(...ys), Math.max(...ys)), false, DRAG[0])
    }
    box.addEventListener('pointerdown', (e) => {
      const target = e.target instanceof Element ? e.target : null
      const a = target?.closest<HTMLElement>('a,summary,button')
      eat = false
      if (!a || !items().includes(a) || !e.isPrimary || e.button || hold || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const p = dress(a), first = !shown
      hold = { id: e.pointerId, cx: e.clientX, cy: e.clientY, x: p.x, y: p.y, moved: false }
      shown = true; flight = false; lens.removeAttribute('data-none')
      x.set(p.x, first, REST[0]); y.set(p.y, first, REST[0]); lift.set(1, false, DRAG[1])
    }, { signal })
    window.addEventListener('pointermove', (e) => {
      if (e.pointerId !== hold?.id) return
      if (!hold.moved && Math.hypot(e.clientX - hold.cx, e.clientY - hold.cy) > 6) { hold.moved = true; try { box.setPointerCapture(e.pointerId) } catch { /* the pointer is gone */ } }
      if (hold.moved) follow(e)
    }, { signal })
    const end = (e: PointerEvent) => {
      if (e.pointerId !== hold?.id) return
      const { moved } = hold, b = box.getBoundingClientRect()
      hold = null
      const inside = e.clientX > b.left - 24 && e.clientX < b.right + 24 && e.clientY > b.top - 24 && e.clientY < b.bottom + 24
      if (e.type === 'pointerup' && moved && inside) {
        // The drop is a choice: one click on the nearest item. The browser's own click after the drag is then eaten, so that there is never a second navigation.
        near(e).click(); eat = true
        setTimeout(() => { eat = false })
      }
      requestAnimationFrame(() => settle())
    }
    window.addEventListener('pointerup', end, { signal }); window.addEventListener('pointercancel', end, { signal })
    // A link that is going to load a page: the marker moves to it now, so the drop flies there while the page loads (the new page draws it there, at rest).
    box.addEventListener('click', (e) => {
      if (eat && e.isTrusted) { e.preventDefault(); e.stopPropagation(); return }
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null
      if (!a || !items().includes(a) || !plainClick(e) || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      box.querySelectorAll('[aria-current]').forEach((o) => o.removeAttribute('aria-current'))
      a.setAttribute('aria-current', 'page')
    }, { capture: true, signal })
    box.addEventListener('dragstart', (e) => e.preventDefault(), { signal })
    let wait = 0
    const watch = new MutationObserver(() => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => settle()) })
    watch.observe(box, { subtree: true, attributeFilter: ['aria-current', 'aria-pressed'] })
    let first = !!carry // the observer reports once at the start: that is not a resize, and must not end the flight
    const size$ = new ResizeObserver(() => { if (first) { first = false; return } settle(true) })
    size$.observe(box)
    // Back or forward from the browser's cache: the page comes back as it was left, with the marker on the link that was clicked. It goes to the current item again.
    window.addEventListener('pageshow', (e) => {
      if (!e.persisted) return
      box.querySelectorAll('[aria-current]').forEach((o) => o.removeAttribute('aria-current'))
      origin?.setAttribute('aria-current', 'page')
      settle(true)
    }, { signal })
    const here = chosen()
    if (carry && here) { dress(here); shown = true; x.set(carry.x, true); y.set(carry.y, true); lift.set(carry.lift, true) }
    settle(!carry)
    undo.push(() => { carried.set(box.className, { x: x.x, y: y.x, lift: lift.x }); cancelAnimationFrame(wait); watch.disconnect(); size$.disconnect(); lens.remove(); box.removeAttribute('data-liquid'); box.removeAttribute('data-over'); box.removeAttribute('data-away'); if (origin) { box.querySelectorAll('[aria-current]').forEach((o) => o.removeAttribute('aria-current')); origin.setAttribute('aria-current', 'page') } })
  }
  document.querySelectorAll<HTMLElement>('.side .wide,.side .narrow').forEach(drop)

  // ---- 2. the press ----
  const bodies = new WeakMap<HTMLElement, Live[]>()
  const touched = new Set<HTMLElement>()
  const body = (el: HTMLElement) => {
    const known = bodies.get(el)
    if (known) return known
    const s: Live[] = []
    const paint = () => { el.style.scale = `${s[0]!.x} ${s[1]!.x}`; el.style.translate = `${s[2]!.x}px ${s[3]!.x}px` }
    s.push(spring(1, 230, 13, 0.0005, paint), spring(1, 230, 13, 0.0005, paint), spring(0, 230, 13, 0.02, paint), spring(0, 230, 13, 0.02, paint))
    bodies.set(el, s); touched.add(el)
    return s
  }
  const to = (el: HTMLElement, v: number[], feel: Feel) => body(el).forEach((s, i) => s.set(v[i]!, false, feel))
  let press: Pressed | null = null
  const track = (e: PointerEvent) => {
    if (!press) return
    const { el, r, feel } = press
    el.style.setProperty('--px', `${((e.clientX - r.left) / r.width) * 100}%`); el.style.setProperty('--py', `${((e.clientY - r.top) / r.height) * 100}%`)
    const base = 1 + feel.grow / Math.max(r.width, r.height), aspect = r.width / r.height, dx = (e.clientX - press.x) / aspect, dy = e.clientY - press.y, len = Math.hypot(dx, dy)
    const f = feel.press as unknown as Feel
    if (!len) return to(el, [base, base, 0, 0], f)
    const nx = dx / len, ny = dy / len, rubber = 1 - 1 / (1 + len / r.height / (5 * aspect)), flat = Math.abs(nx) > Math.abs(ny), st = 1 + (6 / r.height) * rubber * Math.abs(Math.abs(nx) - Math.abs(ny))
    to(el, [base * (flat ? st : 1 / st), base * (flat ? 1 / st : st), nx * 8 * rubber, ny * 8 * rubber], f)
  }
  const free = () => {
    if (!press) return
    press.el.removeAttribute('data-pressed')
    to(press.el, [1, 1, 0, 0], press.feel.release as unknown as Feel)
    press = null
  }
  document.addEventListener('pointerdown', (e) => {
    const target = e.target instanceof Element ? e.target : null
    const el = target?.closest<HTMLElement>('button,.btn')
    if (!el || el.closest('[data-liquid]') || el.closest('.more-box') || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true' || !e.isPrimary || e.button) return
    press = { el, r: el.getBoundingClientRect(), x: e.clientX, y: e.clientY, feel: PRESS[e.pointerType === 'mouse' ? 'mouse' : 'touch'] }
    el.setAttribute('data-pressed', '')
    track(e)
  }, { signal })
  window.addEventListener('pointermove', (e) => { if (press) track(e) }, { signal })
  for (const t of ['pointerup', 'pointercancel', 'blur'] as const) window.addEventListener(t, free, { signal })
  undo.push(() => { for (const el of touched) { el.style.removeProperty('scale'); el.style.removeProperty('translate'); el.style.removeProperty('--px'); el.style.removeProperty('--py'); el.removeAttribute('data-pressed') } })
  document.documentElement.setAttribute('data-motion', '')
  undo.push(() => document.documentElement.removeAttribute('data-motion'))

  return () => { gone.abort(); undo.reverse().forEach((f) => f()) }
}

// A menu click that moves to another page: the page stays until the next one arrives, so the click is acknowledged at once (a line at the top, aria-busy on main), and the
// next page's Liquid (a new one: the Shell is part of each page) ends it and puts the focus on main. This module lives on across such moves, which is how it knows.
let leaving: ReturnType<typeof setTimeout> | undefined
const arrived = () => {
  clearTimeout(leaving); leaving = undefined
  document.documentElement.removeAttribute('data-nav')
  document.getElementById('main')?.removeAttribute('aria-busy')
}
function onClick(e: MouseEvent) {
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('.side a[href]') : null
  if (!a || !plainClick(e) || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.origin !== location.origin || a.href === location.href) return
  document.documentElement.setAttribute('data-nav', ''); document.getElementById('main')?.setAttribute('aria-busy', 'true')
  clearTimeout(leaving); leaving = setTimeout(arrived, 20_000) // a move that never ends must not leave the page marked busy
}

/** Mounts the liquid movement and draws nothing. It runs only while reduced motion and forced colours are both off, and stops when either turns on. */
export function Liquid() {
  useLayoutEffect(() => { // before the first paint: the new page's menu (a new one: the Shell is part of each page) never shows a frame without its drop
    let moved = !!leaving
    if (leaving) { arrived(); document.getElementById('main')?.focus({ preventScroll: true }) } // the link that was clicked is gone with the old page
    document.addEventListener('click', onClick, true)
    const still = matchMedia('(prefers-reduced-motion:reduce)'), forced = matchMedia('(forced-colors:active)')
    let stop: (() => void) | null = null
    const sync = () => {
      const want = !still.matches && !forced.matches
      if (want && !stop) { stop = start(moved); moved = false } // only the first start follows a move
      if (!want && stop) { stop(); stop = null }
    }
    sync()
    still.addEventListener('change', sync); forced.addEventListener('change', sync)
    return () => { document.removeEventListener('click', onClick, true); still.removeEventListener('change', sync); forced.removeEventListener('change', sync); stop?.(); stop = null }
  }, [])
  return null
}
