import { Migration } from '@mikro-orm/migrations';

export class Migration20261207155227_pilot extends Migration {

  override name = 'Migration20261207155227_pilot';

  override up(): void | Promise<void> {
    this.addSql(`create table "pilot_events" ("id" uuid not null, "kind" varchar(32) not null, "process_id" varchar(64) not null, "detail" jsonb not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
  }

}
