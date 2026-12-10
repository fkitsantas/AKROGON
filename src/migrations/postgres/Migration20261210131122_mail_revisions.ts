import { Migration } from '@mikro-orm/migrations';

export class Migration20261210131122_mail_revisions extends Migration {

  override name = 'Migration20261210131122_mail_revisions';

  override up(): void | Promise<void> {
    this.addSql(`create table "mail_draft_revisions" ("id" uuid not null, "draft_id" uuid not null, "revision" int not null, "event" varchar(9) not null, "by_user_id" uuid not null, "by_office_id" uuid not null, "content" text not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "mail_draft_revisions_draft_id_created_at_index" on "mail_draft_revisions" ("draft_id", "created_at");`);

    this.addSql(`alter table "mailbox_messages" add "automatic" boolean not null default false;`);

    this.addSql(`alter table "mail_draft_revisions" add constraint "mail_draft_revisions_event" check (event is not null and event in ('submitted', 'edited', 'returned', 'approved'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "mail_draft_revisions" cascade;`);

    this.addSql(`alter table "mailbox_messages" drop column "automatic";`);
  }

}
