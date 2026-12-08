// Lets a test process import a file from src/ as it is: Next resolves 'server-only' and extensionless imports at build time, Node does not.
// Use: node --experimental-strip-types --import ./ts-hooks.mjs worker.mjs
import { register } from 'node:module'

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
  if (specifier.startsWith('.') && !/\\.\\w+$/.test(specifier)) specifier += '.ts'
  return next(specifier, context)
}`))
