import { Migration } from '@mikro-orm/migrations';

export class Migration20261212005207_mail_client_grants extends Migration {

  override name = 'Migration20261212005207_mail_client_grants';

  override up(): void | Promise<void> {
    this.addSql(`create table "mailbox_client_grants" ("id" uuid not null, "mailbox_id" uuid not null, "user_id" uuid not null, "active_marker" smallint null, "granted_by" uuid not null, "created_at" timestamptz(3) not null, "revealed_at" timestamptz(3) null, "ended_at" timestamptz(3) null, "ended_reason" varchar(16) null, primary key ("id"));`);
    this.addSql(`create index "mailbox_client_grants_user_id_index" on "mailbox_client_grants" ("user_id");`);
    this.addSql(`alter table "mailbox_client_grants" add constraint "mailbox_client_grants_live" unique ("mailbox_id", "user_id", "active_marker");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "mailbox_client_grants" cascade;`);
  }

}
