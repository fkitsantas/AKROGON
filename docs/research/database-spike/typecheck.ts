import { MikroORM } from '@mikro-orm/mysql'
import { Office } from './typecheck-model'
export async function f(orm: MikroORM) {
  const o = await orm.em.fork().findOneOrFail(Office, 'x')
  const a: bigint = o.feeMinor; const b: Date = o.createdAt
  // @ts-expect-error wrong property type must be rejected
  const c: number = o.email
  // @ts-expect-error unknown field in a filter must be rejected
  await orm.em.fork().find(Office, { nope: 1 })
  return [a, b, c]
}
