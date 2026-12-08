// Lets a test process import a file from src/ as it is: Next resolves 'server-only' and extensionless imports at build time, Node does not.
// Use: node --experimental-strip-types --import ./ts-hooks.mjs worker.mjs
import { register } from 'node:module'

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
  if (specifier === 'next/headers') return next('next/headers.js', context) // a package file without an exports entry
  if (specifier.startsWith('.') && !/\\.\\w+$/.test(specifier)) {
    try { return await next(specifier + '.ts', context) } catch { return next(specifier + '/index.ts', context) } // a folder with an index
  }
  return next(specifier, context)
}`))
