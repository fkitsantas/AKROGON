// Unpacks a downloaded release zip (updates.ts) once its hash has been checked. Refuses anything that could write outside the target.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'

// Enough of the zip format for our own releases, whose hash is checked first. Node has no unzip, and shared hosts may
// not have the command. No zip64, encryption or links.
/** Extracts the entries under `prefix` into `target`. Throws BAD_DOWNLOAD for a damaged zip, a link, or a name with `..`, a backslash or an empty part. */
export function unzip(zip: Buffer, prefix: string, target: string) {
  const bad = (why: string) => Object.assign(new Error('Bad zip: ' + why), { code: 'BAD_DOWNLOAD' })
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0) throw bad('no directory')
  let at = zip.readUInt32LE(end + 16)
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw bad('damaged directory')
    const method = zip.readUInt16LE(at + 10), packed = zip.readUInt32LE(at + 20), size = zip.readUInt32LE(at + 24)
    const nameLength = zip.readUInt16LE(at + 28), type = (zip.readUInt32LE(at + 38) >>> 16) & 0o170000, local = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    if (!name.startsWith(prefix) || name.endsWith('/')) continue
    const relative = name.slice(prefix.length)
    if (type === 0o120000 || /[\\\0]/.test(relative) || relative.split('/').some((part) => part === '' || part === '.' || part === '..')) throw bad('unsafe entry')
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(start, start + packed)
    const content = method === 0 ? data : method === 8 ? inflateRawSync(data, { maxOutputLength: size + 1 }) : undefined
    if (content?.length !== size) throw bad('damaged entry')
    const file = path.join(target, relative)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
}
