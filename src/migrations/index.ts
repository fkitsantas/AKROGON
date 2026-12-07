// Imported statically so migrations are bundled into the release. Add each new one to both lists, in order.
import { Migration20261207155227_pilot as mysql1 } from './mysql/Migration20261207155227_pilot'
import { Migration20261207155227_pilot as postgres1 } from './postgres/Migration20261207155227_pilot'

export const migrations = { mysql: [mysql1], postgres: [postgres1] }
