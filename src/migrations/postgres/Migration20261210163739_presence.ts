import { Migration } from '@mikro-orm/migrations';

export class Migration20261210163739_presence extends Migration {

  override name = 'Migration20261210163739_presence';

  override up(): void | Promise<void> {
    this.addSql(`create table "presence" ("user_id" uuid not null, "seen_at" timestamptz(3) null, "appear_offline" boolean not null default false, primary key ("user_id"));`);
    this.addSql(`create index "presence_seen_at_index" on "presence" ("seen_at");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "presence" cascade;`);
  }

}
