// Liquid movement, after Glisse 1.0 (c) 2026 Kelvin Zhang, MIT: same springs and distances, written again small. No WebGL.
// 1. The selected item of a menu is a drop of glass: it lifts, bends what is under it, can be dragged, and settles.
// 2. A pressed button swells, stretches towards the pointer and springs back, lit where it is touched.
// Without this file, or with reduced motion, menus and buttons work the same and stand still.
(() => {
  const still = matchMedia('(prefers-reduced-motion:reduce)')
  const chromium = !!navigator.userAgentData?.brands?.some((b) => b.brand === 'Chromium') // only Chromium bends a backdrop with an SVG filter
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

  // ---- springs: one frame loop that stops when nothing moves ----
  const moving = new Set(); let frame = 0, last = 0
  const tick = (t) => {
    const dt = clamp((t - last) / 1000, 0, .05), n = Math.ceil(dt / .002) || 1; last = t; frame = 0
    const paints = new Set()
    for (const s of moving) {
      for (let i = 0; i < n; i++) { s.v += (-s.k * (s.x - s.to) - s.c * s.v) * dt / n; s.x += s.v * dt / n }
      if (Math.abs(s.x - s.to) < s.eps && Math.abs(s.v) < s.eps * 20) { s.x = s.to; s.v = 0; moving.delete(s) }
      paints.add(s.paint)
    }
    paints.forEach((p) => p()); if (moving.size) go()
  }
  const go = () => { if (!frame) { if (!moving.size || performance.now() - last > 100) last = performance.now(); frame = requestAnimationFrame(tick) } }
  const spring = (x, k, c, eps, paint) => {
    const s = { x, to: x, v: 0, k, c, eps, paint }
    s.set = (to, now, feel) => { if (feel) [s.k, s.c] = feel; s.to = to; if (now || still.matches) { s.x = to; s.v = 0; moving.delete(s); paint() } else { moving.add(s); go() } }
    return s
  }

  // ---- the lens: a map that pushes the picture inwards near the rim, strongest at the very edge, with a little colour split ----
  const NS = 'http://www.w3.org/2000/svg'; const defs = document.createElementNS(NS, 'svg')
  defs.setAttribute('aria-hidden', 'true'); defs.style.cssText = 'position:absolute;width:0;height:0'; document.body.append(defs)
  const made = new Map()
  const bend = (w, h, r) => {
    const key = `${w}x${h}x${r}`; if (made.has(key)) return made.get(key)
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), d = g.createImageData(w, h), rim = Math.min(11, h / 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const px = x + .5 - w / 2, py = y + .5 - h / 2, qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r)
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy), depth = r - len - Math.min(Math.max(qx, qy), 0)
      let nx = 0, ny = 0; if (len) { nx = ox / len * Math.sign(px); ny = oy / len * Math.sign(py) } else if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py)
      const a = clamp(1 - depth / rim, 0, 1) ** 2, i = (y * w + x) * 4
      d.data[i] = 128 - nx * a * 127; d.data[i + 1] = 128 - ny * a * 127; d.data[i + 2] = 128; d.data[i + 3] = 255
    }
    g.putImageData(d, 0, 0)
    const id = `lens-${made.size}`, only = { r: '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0', g: '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0', b: '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0' }
    const pass = (ch, scale) => `<feDisplacementMap in="SourceGraphic" in2="m" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d${ch}"/><feColorMatrix in="d${ch}" values="${only[ch]} 0 0 0 1 0" result="${ch}"/>`
    defs.insertAdjacentHTML('beforeend', `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${c.toDataURL()}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>${pass('r', 15)}${pass('g', 16)}${pass('b', 17)}<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen"/></filter>`)
    made.set(key, id); return id
  }

  // ---- 1. the drop ----
  const REST = [[700, 40], [676, 40]], DRAG = [[2500, 94], [576, 44.2]]
  function drop(box) {
    const lens = document.createElement('span'); lens.className = 'lens'; lens.setAttribute('aria-hidden', 'true'); box.prepend(lens); box.dataset.liquid = ''
    const items = () => [...box.querySelectorAll('a,summary,button')].filter((a) => !a.closest('.mbox') && a.offsetParent)
    const chosen = () => items().find((a) => a.matches('[aria-current],[aria-pressed=true]'))
    const at = (a) => { const b = box.getBoundingClientRect(), r = a.getBoundingClientRect(); return { x: r.left - b.left - box.clientLeft, y: r.top - b.top - box.clientTop, w: r.width, h: r.height } }
    let size = { w: 0, h: 0 }, hold = null, shown = false, eat = false, flight = false
    const paint = () => {
      if (!size.w) return
      const l = lift.x, far = Math.hypot(x.x - x.to, y.x - y.to)
      if (flight && far < 14) { flight = false; lift.set(0, false, REST[1]) }
      const pull = (v) => Math.min(.2, Math.abs(v) / 7000), sx = (1 + 14 / size.w * l) * (1 + pull(x.v) - pull(y.v) * .4), sy = (1 + 12 / size.h * l) * (1 + pull(y.v) - pull(x.v) * .4)
      lens.style.transform = `translate(${x.x}px,${y.x}px) scale(${sx},${sy})`; lens.style.setProperty('--l', clamp(l, 0, 1).toFixed(3))
      box.toggleAttribute('data-over', l > .4); box.toggleAttribute('data-away', l > .4 || far > 10)
    }
    const x = spring(0, ...REST[0], .05, paint), y = spring(0, ...REST[0], .05, paint), lift = spring(0, ...REST[1], .002, paint)
    const dress = (a) => {
      const p = at(a), cs = getComputedStyle(a); size = p; lens.style.width = p.w + 'px'; lens.style.height = p.h + 'px'; lens.style.borderRadius = cs.borderRadius
      lens.style.setProperty('--fill', cs.getPropertyValue('--accent'))
      if (chromium && !still.matches) { const w = Math.round(p.w), h = Math.round(p.h); lens.style.setProperty('--bend', `url(#${bend(w, h, Math.round(Math.min(parseFloat(cs.borderTopLeftRadius) || 0, h / 2, w / 2)))})`) }
      return p
    }
    const settle = (now) => {
      if (hold) return
      const a = chosen(); lens.toggleAttribute('data-none', !a); if (!a) { shown = false; lift.set(0, true); return }
      const p = dress(a), jump = now || !shown; shown = true
      if (!jump && !still.matches && Math.hypot(p.x - x.x, p.y - y.x) > 14) { flight = true; lift.set(1, false, REST[1]) } else lift.set(0, jump, REST[1])
      x.set(p.x, jump, REST[0]); y.set(p.y, jump, REST[0])
    }
    const near = (e) => { const all = items(), d = (a) => { const r = a.getBoundingClientRect(); return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) }; return all.reduce((m, a) => (d(a) < d(m) ? a : m), all[0]) }
    const follow = (e) => {
      const all = items().map(at), xs = all.map((p) => p.x), ys = all.map((p) => p.y)
      x.set(clamp(hold.x + e.clientX - hold.cx, Math.min(...xs), Math.max(...xs)), false, DRAG[0]); y.set(clamp(hold.y + e.clientY - hold.cy, Math.min(...ys), Math.max(...ys)), false, DRAG[0])
    }
    box.addEventListener('pointerdown', (e) => {
      const a = e.target.closest('a,summary,button'); eat = false
      if (!a || !items().includes(a) || !e.isPrimary || e.button || hold || still.matches || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const p = dress(a), first = !shown; hold = { id: e.pointerId, cx: e.clientX, cy: e.clientY, x: p.x, y: p.y, moved: false }; shown = true; flight = false; lens.removeAttribute('data-none')
      x.set(p.x, first, REST[0]); y.set(p.y, first, REST[0]); lift.set(1, false, DRAG[1])
    })
    addEventListener('pointermove', (e) => {
      if (e.pointerId !== hold?.id) return
      if (!hold.moved && Math.hypot(e.clientX - hold.cx, e.clientY - hold.cy) > 6) { hold.moved = true; try { box.setPointerCapture(e.pointerId) } catch {} }
      if (hold.moved) follow(e)
    })
    const end = (e) => {
      if (e.pointerId !== hold?.id) return
      const { moved } = hold, b = box.getBoundingClientRect(); hold = null
      const inside = e.clientX > b.left - 24 && e.clientX < b.right + 24 && e.clientY > b.top - 24 && e.clientY < b.bottom + 24
      if (e.type === 'pointerup' && moved && inside) { near(e).click(); eat = true; setTimeout(() => { eat = false }) } // after the drop, the browser's own click is not a second one
      requestAnimationFrame(() => settle())
    }
    addEventListener('pointerup', end); addEventListener('pointercancel', end)
    box.addEventListener('click', (e) => { if (eat && e.isTrusted) { e.preventDefault(); e.stopPropagation() } }, true)
    box.addEventListener('dragstart', (e) => e.preventDefault())
    let wait = 0; new MutationObserver(() => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => settle()) }).observe(box, { subtree: true, attributeFilter: ['aria-current', 'aria-pressed'] })
    new ResizeObserver(() => settle(true)).observe(box); settle(true)
  }
  document.querySelectorAll('.side .wide,.side .narrow,.mbar,.mswitch').forEach(drop)
  // Mockup only: a page that is not drawn here can still be chosen, so the movement can be felt everywhere.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('.side a,.mbar a'); if (!a || a.closest('.mbox') || ['home', 'files'].includes(a.dataset.page)) return
    document.querySelectorAll('.side a[aria-current],.mbar a[aria-current]').forEach((o) => o.removeAttribute('aria-current')); a.setAttribute('aria-current', 'page')
  })

  // ---- 2. the press ----
  const FEEL = { mouse: { grow: 6, press: [417.6, 29.2], release: [230, 13] }, touch: { grow: 15, press: [515, 27.3], release: [250, 11.8] } }
  const bodies = new WeakMap()
  const body = (el) => {
    if (bodies.has(el)) return bodies.get(el)
    const s = []; const paint = () => { el.style.scale = `${s[0].x} ${s[1].x}`; el.style.translate = `${s[2].x}px ${s[3].x}px` }
    s.push(spring(1, 230, 13, .0005, paint), spring(1, 230, 13, .0005, paint), spring(0, 230, 13, .02, paint), spring(0, 230, 13, .02, paint)); bodies.set(el, s); return s
  }
  const to = (el, v, feel) => body(el).forEach((s, i) => s.set(v[i], false, feel))
  let press = null
  const track = (e) => {
    const { el, r, feel } = press; el.style.setProperty('--px', `${(e.clientX - r.left) / r.width * 100}%`); el.style.setProperty('--py', `${(e.clientY - r.top) / r.height * 100}%`)
    const base = 1 + feel.grow / Math.max(r.width, r.height), aspect = r.width / r.height, dx = (e.clientX - press.x) / aspect, dy = e.clientY - press.y, len = Math.hypot(dx, dy)
    if (!len) return to(el, [base, base, 0, 0], feel.press)
    const nx = dx / len, ny = dy / len, rubber = 1 - 1 / (1 + len / r.height / (5 * aspect)), flat = Math.abs(nx) > Math.abs(ny), st = 1 + 6 / r.height * rubber * Math.abs(Math.abs(nx) - Math.abs(ny))
    to(el, [base * (flat ? st : 1 / st), base * (flat ? 1 / st : st), nx * 8 * rubber, ny * 8 * rubber], feel.press)
  }
  const free = () => { if (!press) return; delete press.el.dataset.pressed; to(press.el, [1, 1, 0, 0], press.feel.release); press = null }
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.stage button,.stage .btn'); if (!el || el.closest('[data-liquid]') || el.disabled || !e.isPrimary || e.button || still.matches) return
    press = { el, r: el.getBoundingClientRect(), x: e.clientX, y: e.clientY, feel: FEEL[e.pointerType === 'mouse' ? 'mouse' : 'touch'] }; el.dataset.pressed = ''; track(e)
  })
  addEventListener('pointermove', (e) => { if (press) track(e) }); for (const t of ['pointerup', 'pointercancel', 'blur']) addEventListener(t, free)
  document.documentElement.dataset.motion = ''
})()
