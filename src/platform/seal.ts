import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Key } from './keys'

// Stored credentials (docs/security-model.md, Keys): AES-256-GCM with a fresh 12-byte nonce, a 16-byte tag and the id of the key used. `where` ("table:row:column")
// is authenticated but not stored, so a sealed value copied to another record, or another column, does not open. Form: "v1.<key id>.<base64url(nonce, tag, ciphertext)>".
// Pure (the keys are given), so a test can use it alone; src/platform/credentials.ts uses the lodge's own keys. Errors say only SEAL_BAD: never the value, the key or why.
const bad = () => Object.assign(new Error('SEAL_BAD'), { code: 'SEAL_BAD' })

export function sealWith(key: Key, where: string, secret: string): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key.key, 'hex'), nonce)
  cipher.setAAD(Buffer.from(where))
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return `v1.${key.id}.${Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url')}`
}

// Any key of the list opens what it sealed, so an old key still works until it is retired.
export function unsealWith(list: readonly Key[], where: string, sealed: string): string {
  const [version, id, data, extra] = sealed.split('.')
  const key = list.find((k) => String(k.id) === id)
  const raw = data ? Buffer.from(data, 'base64url') : Buffer.alloc(0)
  if (version !== 'v1' || extra !== undefined || !key || raw.length < 28) throw bad()
  try {
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key.key, 'hex'), raw.subarray(0, 12))
    decipher.setAAD(Buffer.from(where))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch { throw bad() }
}
