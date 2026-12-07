import { open } from './model.ts'
const [url, server, name, mode] = process.argv.slice(2)
const orm = await open(url!, server!)
const r = await orm.migrator.create(undefined, false, mode === 'initial', name)
console.log(r.fileName || '(no changes)'); console.log(r.diff.up.join('\n'))
await orm.close(true)
