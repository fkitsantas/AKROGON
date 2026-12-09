// Like ts-hooks.mjs, and one thing more: `next/headers` is replaced by a stand-in whose cookies() holds the session token of the call being served, so that the
// REAL guards (requirePermission, requireHolder, requireSession) run in a test process, against a real `sessions` row, with no screen in between.
// The token travels in an AsyncLocalStorage that transfers-worker.mjs fills for each call; concurrent calls in one process never see each other's.
// Use: node --experimental-strip-types --import ./transfers-hooks.mjs transfers-worker.mjs
import { register } from 'node:module'

const standIn = `import { AsyncLocalStorage } from 'node:async_hooks'
const als = (globalThis.__akrogonSession ??= new AsyncLocalStorage())
export const headers = async () => ({ get: () => null }) // no pilot header: the pilot secret opens nothing here
// The store is the token, and optionally ";lodge" / ";chapter" / ";both" after it: the phone's switch cookie (an empty token with a switch is a visitor who has one).
export const cookies = async () => ({ get: (name) => { const [token, scope] = String(als.getStore() ?? '').split(';'); return token && String(name).endsWith('akrogon_session') ? { name, value: token } : scope && name === 'akrogon_scope' ? { name, value: scope } : undefined } })
`
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
  if (specifier === 'next/headers') return { url: 'data:text/javascript,' + ${JSON.stringify(encodeURIComponent(standIn))}, shortCircuit: true }
  if (specifier.startsWith('.') && !/\\.\\w+$/.test(specifier)) {
    try { return await next(specifier + '.ts', context) } catch { return next(specifier + '/index.ts', context) }
  }
  return next(specifier, context)
}`))
