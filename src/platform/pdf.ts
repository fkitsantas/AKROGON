// A small PDF writer, pure JavaScript, no dependency: A4, the built-in Helvetica fonts (nothing is embedded), a title, headings, paragraphs and tables.
// shortcut: text is Latin-1 plus the usual typographic marks (WinAnsi); any other letter (Greek, Cyrillic, ...) prints as "?" until a font is embedded.
// Table rows may continue onto the next page, line by line. Used by the minutes now and by the summons later: keep it generic.
export type Block = { heading: string } | { paragraph: string } | { table: { head?: string[]; rows: string[][] } }
export type Document = { title: string; blocks: Block[] }

const W = 595, H = 842, MARGIN = 56, BOTTOM = 60, TOP = H - MARGIN
// Helvetica advance widths of characters 32 to 126, in 1/1000 em.
const WIDTHS = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584]
const WIN: Record<number, number> = { 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2013: 0x96, 0x2014: 0x97, 0x2022: 0x95, 0x2026: 0x85, 0x20ac: 0x80 }

// One byte per character, as the font expects; anything else is "?". Tabs and line breaks are spaces (the caller splits paragraphs).
const encode = (text: string): number[] => [...text].map((c) => {
  const n = c.codePointAt(0)!
  if (n === 9 || n === 10 || n === 13) return 32
  if ((n >= 32 && n <= 126) || (n >= 160 && n <= 255)) return n
  return WIN[n] ?? 63
})
const widthOf = (bytes: number[], size: number, bold: boolean) => bytes.reduce((s, b) => s + (b >= 32 && b <= 126 ? WIDTHS[b - 32]! : 556), 0) * size / 1000 * (bold ? 1.08 : 1)

// Break into lines no wider than `max`. A word wider than a line is cut where it overflows.
function wrap(text: string, size: number, bold: boolean, max: number): number[][] {
  const lines: number[][] = []
  for (const para of text.split(/\r\n|\r|\n/)) {
    let line: number[] = []
    const put = (word: number[]) => {
      const joined = line.length ? [...line, 32, ...word] : word
      if (widthOf(joined, size, bold) <= max) { line = joined; return }
      if (line.length) { lines.push(line); line = [] }
      for (const b of word) { if (line.length && widthOf([...line, b], size, bold) > max) { lines.push(line); line = [] } line.push(b) }
    }
    for (const word of para.split(/ +/)) if (word) put(encode(word))
    lines.push(line)
  }
  return lines
}
const literal = (bytes: number[]) => bytes.map((b) => (b === 40 || b === 41 || b === 92 ? `\\${String.fromCharCode(b)}` : b > 126 ? `\\${b.toString(8).padStart(3, '0')}` : String.fromCharCode(b))).join('')

export function makePdf(doc: Document): Buffer {
  const pages: string[][] = [[]]
  let y = TOP
  const page = () => pages[pages.length - 1]!
  const room = (need: number) => { if (y - need < BOTTOM) { pages.push([]); y = TOP } }
  const text = (x: number, bytes: number[], size: number, bold: boolean) => page().push(`BT /F${bold ? 2 : 1} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${literal(bytes)}) Tj ET`)
  const flow = (value: string, size: number, bold: boolean, gap: number) => {
    const lead = size * 1.35
    for (const line of wrap(value, size, bold, W - 2 * MARGIN)) { room(lead); y -= lead; if (line.length) text(MARGIN, line, size, bold) }
    y -= gap
  }
  flow(doc.title, 18, true, 10)
  for (const block of doc.blocks) {
    if ('heading' in block) { room(40); y -= 6; flow(block.heading, 13, true, 3) }
    else if ('paragraph' in block) flow(block.paragraph, 10.5, false, 6)
    else {
      const { head, rows } = block.table, cols = Math.max(head?.length ?? 0, ...rows.map((r) => r.length), 1), cw = (W - 2 * MARGIN) / cols
      const row = (cells: string[], bold: boolean) => {
        const wrapped = Array.from({ length: cols }, (_, c) => wrap(cells[c] ?? '', 9.5, bold, cw - 8))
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
  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Count ${total} /Kids [${pages.map((_, i) => `${5 + 2 * i} 0 R`).join(' ')}] >>`)
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  pages.forEach((lines, i) => {
    const stream = lines.join('\n')
    object(5 + 2 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`)
    object(6 + 2 * i, `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
  })
  const count = 5 + 2 * total, start = size
  add(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`)
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
  return Buffer.concat(parts)
}
