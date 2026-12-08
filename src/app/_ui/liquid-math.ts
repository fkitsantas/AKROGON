// The parts of the liquid movement that need no browser: the spring, the lens map and the question "is this a plain click". Only erasable types, so that a
// test can load this file directly. The movement itself is in Liquid.tsx. Written again, small, after Glisse 1.0 (c) 2026 Kelvin Zhang, MIT: licence text in
// third-party/glisse-LICENSE.txt (also in the release).

export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

export type Spring = { x: number; v: number; to: number; k: number; c: number; eps: number }

// One step of a spring (stiffness k, damping c) over dt seconds, in small slices so that a long frame cannot blow it up. True while it still moves.
export function step(s: Spring, dt: number): boolean {
  const slices = Math.ceil(dt / 0.002) || 1
  for (let i = 0; i < slices; i++) {
    s.v += ((-s.k * (s.x - s.to) - s.c * s.v) * dt) / slices
    s.x += (s.v * dt) / slices
  }
  if (Math.abs(s.x - s.to) < s.eps && Math.abs(s.v) < s.eps * 20) { s.x = s.to; s.v = 0; return false }
  return true
}

// The map that bends the picture under a drop of glass: near the rim the picture is pushed inwards, strongest at the very edge. Red and green carry the
// direction (128 is none). `r` is the corner radius.
export function lensMap(w: number, h: number, r: number): Uint8ClampedArray<ArrayBuffer> {
  const data = new Uint8ClampedArray(new ArrayBuffer(w * h * 4))
  const rim = Math.min(11, h / 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2
      const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r)
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy)
      const depth = r - len - Math.min(Math.max(qx, qy), 0)
      let nx = 0, ny = 0
      if (len) { nx = (ox / len) * Math.sign(px); ny = (oy / len) * Math.sign(py) } else if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py)
      const a = clamp(1 - depth / rim, 0, 1) ** 2, i = (y * w + x) * 4
      data[i] = 128 - nx * a * 127; data[i + 1] = 128 - ny * a * 127; data[i + 2] = 128; data[i + 3] = 255
    }
  }
  return data
}

type Clicked = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }
// A click that should move the drop: the main button, no modifier (they open another tab or window), not already handled by someone else.
export const plainClick = (e: Clicked): boolean => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented
