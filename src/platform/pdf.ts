import { deflateSync } from 'node:zlib'
import { BOLD, REGULAR } from './pdf-font-data'

// A small PDF writer, pure JavaScript, no dependency: A4, a title, headings, paragraphs and tables. The text is set in Liberation Sans (SIL OFL 1.1, third-party/fonts), embedded as a
// TrueType font with Identity-H encoding and a ToUnicode map, so every Latin accent, Greek and Cyrillic print and the text can be copied back out. The two faces are subsets of
// about 100 KB each, made once (scripts/make-pdf-fonts.mjs) and compressed in each file. A letter the fonts do not have prints as "?". No kerning or mark positioning: write accented
// letters as one character (the usual way). Table rows may continue onto the next page, line by line. Used by the minutes now and by the summons later: keep it generic.
/** One block of a document: a heading, a paragraph, or a table with an optional header row. */
export type Block = { heading: string } | { paragraph: string } | { table: { head?: string[]; rows: string[][] } }
/** A title and its blocks. */
export type Document = { title: string; blocks: Block[] }

const W = 595, H = 842, MARGIN = 56, BOTTOM = 60, TOP = H - MARGIN

// ---------- the font ----------
type Face = { data: Buffer; upm: number; ascent: number; descent: number; box: number[]; advances: number[]; glyphOf: (cp: number) => number }
const u16 = (b: Buffer, o: number) => b.readUInt16BE(o), s16 = (b: Buffer, o: number) => b.readInt16BE(o)
function parse(data: Buffer): Face {
  const tables = new Map<string, number>()
  for (let i = 0; i < u16(data, 4); i++) tables.set(data.toString('latin1', 12 + 16 * i, 16 + 16 * i), data.readUInt32BE(20 + 16 * i))
  const at = (tag: string) => { const o = tables.get(tag); if (o === undefined) throw new Error(`font has no ${tag}`); return o }
  const head = at('head'), hhea = at('hhea'), hmtx = at('hmtx'), cmap = at('cmap')
  const count = u16(data, hhea + 34), glyphs = u16(data, at('maxp') + 4)
  const advances = Array.from({ length: glyphs }, (_, g) => u16(data, hmtx + 4 * Math.min(g, count - 1)))
  // The best Unicode subtable: format 12 (any plane), else format 4 (the first 65536 characters).
  let table = -1, format = 0
  for (let i = 0; i < u16(data, cmap + 2); i++) {
    const platform = u16(data, cmap + 4 + 8 * i), encoding = u16(data, cmap + 6 + 8 * i), o = cmap + data.readUInt32BE(cmap + 8 + 8 * i), f = u16(data, o)
    if ((platform === 3 && encoding === 10 && f === 12) || ((platform === 3 && encoding === 1) || platform === 0) && f === 4 && format !== 12) { table = o; format = f }
  }
  if (table < 0) throw new Error('font has no Unicode map')
  const glyphOf = (cp: number): number => {
    if (format === 12) {
      for (let g = 0, n = data.readUInt32BE(table + 12); g < n; g++) {
        const o = table + 16 + 12 * g, start = data.readUInt32BE(o), end = data.readUInt32BE(o + 4)
        if (cp >= start && cp <= end) return data.readUInt32BE(o + 8) + cp - start
      }
      return 0
    }
    if (cp > 0xffff) return 0
    const n = u16(data, table + 6) / 2, ends = table + 14, starts = ends + 2 * n + 2, deltas = starts + 2 * n, ranges = deltas + 2 * n
    for (let s = 0; s < n; s++) {
      if (cp > u16(data, ends + 2 * s)) continue
      if (cp < u16(data, starts + 2 * s)) return 0
      const range = u16(data, ranges + 2 * s)
      if (!range) return (cp + u16(data, deltas + 2 * s)) & 0xffff
      const g = u16(data, ranges + 2 * s + range + 2 * (cp - u16(data, starts + 2 * s)))
      return g ? (g + u16(data, deltas + 2 * s)) & 0xffff : 0
    }
    return 0
  }
  return { data, upm: u16(data, head + 18), ascent: s16(data, hhea + 4), descent: s16(data, hhea + 6), box: [s16(data, head + 36), s16(data, head + 38), s16(data, head + 40), s16(data, head + 42)], advances, glyphOf }
}
const faces = { regular: parse(Buffer.from(REGULAR, 'base64')), bold: parse(Buffer.from(BOLD, 'base64')) }

// Text as glyph numbers of one face. Controls are spaces (the caller splits paragraphs); a character the font lacks is "?".
const clean = (text: string) => [...text].map((c) => { const n = c.codePointAt(0)!; return n < 32 || (n >= 127 && n < 160) ? 32 : n })
const glyphs = (face: Face, cps: number[]): { g: number; cp: number }[] => cps.map((cp) => { const g = face.glyphOf(cp); return g ? { g, cp } : { g: face.glyphOf(63), cp: 63 } })
type Run = { g: number; cp: number }[]
const widthOf = (face: Face, run: Run, size: number) => run.reduce((s, r) => s + face.advances[r.g]!, 0) * size / face.upm

// Break into lines no wider than `max`. A word wider than a line is cut where it overflows.
function wrap(text: string, size: number, face: Face, max: number): Run[] {
  const lines: Run[] = [], space = glyphs(face, [32])
  for (const para of text.split(/\r\n|\r|\n/)) {
    let line: Run = []
    const put = (word: Run) => {
      const joined = line.length ? [...line, ...space, ...word] : word
      if (widthOf(face, joined, size) <= max) { line = joined; return }
      if (line.length) { lines.push(line); line = [] }
      for (const c of word) { if (line.length && widthOf(face, [...line, c], size) > max) { lines.push(line); line = [] } line.push(c) }
    }
    for (const word of para.split(/ +/)) if (word) put(glyphs(face, clean(word)))
    lines.push(line)
  }
  return lines
}

const hex = (n: number, digits = 4) => n.toString(16).padStart(digits, '0')
const utf16 = (cp: number) => (cp > 0xffff ? hex(0xd800 + ((cp - 0x10000) >> 10)) + hex(0xdc00 + ((cp - 0x10000) & 0x3ff)) : hex(cp))

/** Lays out the document on A4 pages and returns the PDF bytes. Pure: no I/O. */
export function makePdf(doc: Document): Buffer {
  const pages: string[][] = [[]]
  const used = { regular: new Map<number, number>(), bold: new Map<number, number>() } // glyph -> first character, for the widths and the ToUnicode map
  let y = TOP
  const page = () => pages[pages.length - 1]!
  const room = (need: number) => { if (y - need < BOTTOM) { pages.push([]); y = TOP } }
  const text = (x: number, run: Run, size: number, bold: boolean) => {
    const key = bold ? 'bold' : 'regular'
    for (const r of run) if (!used[key].has(r.g)) used[key].set(r.g, r.cp)
    page().push(`BT /F${bold ? 2 : 1} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td <${run.map((r) => hex(r.g)).join('')}> Tj ET`)
  }
  const flow = (value: string, size: number, bold: boolean, gap: number) => {
    const lead = size * 1.35
    for (const line of wrap(value, size, bold ? faces.bold : faces.regular, W - 2 * MARGIN)) { room(lead); y -= lead; if (line.length) text(MARGIN, line, size, bold) }
    y -= gap
  }
  flow(doc.title, 18, true, 10)
  for (const block of doc.blocks) {
    if ('heading' in block) { room(40); y -= 6; flow(block.heading, 13, true, 3) }
    else if ('paragraph' in block) flow(block.paragraph, 10.5, false, 6)
    else {
      const { head, rows } = block.table, cols = Math.max(head?.length ?? 0, ...rows.map((r) => r.length), 1), cw = (W - 2 * MARGIN) / cols
      const row = (cells: string[], bold: boolean) => {
        const wrapped = Array.from({ length: cols }, (_, c) => wrap(cells[c] ?? '', 9.5, bold ? faces.bold : faces.regular, cw - 8))
        const lines = Math.max(...wrapped.map((w) => w.length))
        for (let i = 0; i < lines; i++) {
          room(13); y -= 13
          wrapped.forEach((w, c) => { if (w[i]?.length) text(MARGIN + c * cw + 2, w[i]!, 9.5, bold) })
        }
        y -= 3
        page().push(`0.7 G ${MARGIN} ${y.toFixed(1)} m ${W - MARGIN} ${y.toFixed(1)} l S`)
        y -= 3
      }
      if (head) row(head, true)
      for (const r of rows) row(r, false)
      y -= 6
    }
  }
  const total = pages.length
  const parts: Buffer[] = [], offsets: number[] = []
  let size = 0
  const add = (s: string | Buffer) => { const b = typeof s === 'string' ? Buffer.from(s, 'latin1') : s; parts.push(b); size += b.length }
  const object = (n: number, body: string) => { offsets[n] = size; add(`${n} 0 obj\n${body}\nendobj\n`) }
  const stream = (n: number, dict: string, data: Buffer) => { offsets[n] = size; add(`${n} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`); add(data); add('\nendstream\nendobj\n') }
  // Objects: 1 catalog, 2 pages, then six for each face (3..8 regular, 9..14 bold), then two for each page.
  const first = 15
  add('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Count ${total} /Kids [${pages.map((_, i) => `${first + 2 * i} 0 R`).join(' ')}] >>`)
  ;(['regular', 'bold'] as const).forEach((key, k) => {
    const face = faces[key], n = 3 + 6 * k, name = `AKROGON+Sans${key === 'bold' ? 'Bold' : 'Regular'}`, ids = [...used[key].keys()].sort((a, b) => a - b), scale = (v: number) => Math.round(v * 1000 / face.upm)
    object(n, `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${n + 1} 0 R] /ToUnicode ${n + 2} 0 R >>`)
    object(n + 1, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${n + 3} 0 R /DW 1000 /CIDToGIDMap /Identity /W [${ids.map((g) => `${g} [${scale(face.advances[g]!)}]`).join(' ')}] >>`)
    const entries = ids.map((g) => `<${hex(g)}> <${utf16(used[key].get(g)!)}>`)
    const blocks = Array.from({ length: Math.ceil(entries.length / 100) }, (_, i) => `${entries.slice(100 * i, 100 * i + 100).length} beginbfchar\n${entries.slice(100 * i, 100 * i + 100).join('\n')}\nendbfchar`)
    stream(n + 2, '', Buffer.from(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`, 'latin1'))
    object(n + 3, `<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${face.box.map(scale).join(' ')}] /ItalicAngle 0 /Ascent ${scale(face.ascent)} /Descent ${scale(face.descent)} /CapHeight ${scale(face.ascent)} /StemV ${key === 'bold' ? 140 : 80} /FontFile2 ${n + 4} 0 R >>`)
    stream(n + 4, `/Filter /FlateDecode /Length1 ${face.data.length}`, deflateSync(face.data, { level: 9 }))
    // object n+5 is unused; it keeps the numbering simple
    object(n + 5, 'null')
  })
  pages.forEach((lines, i) => {
    const content = lines.join('\n')
    object(first + 2 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 9 0 R >> >> /Contents ${first + 2 * i + 1} 0 R >>`)
    stream(first + 2 * i + 1, '', Buffer.from(content, 'latin1'))
  })
  const count = first + 2 * total, start = size
  add(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`)
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
  return Buffer.concat(parts)
}
