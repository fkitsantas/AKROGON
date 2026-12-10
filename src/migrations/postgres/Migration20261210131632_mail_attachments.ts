import { Migration } from '@mikro-orm/migrations';

export class Migration20261210131632_mail_attachments extends Migration {

  override name = 'Migration20261210131632_mail_attachments';

  override up(): void | Promise<void> {
    this.addSql(`create table "mail_attachments" ("id" uuid not null, "mailbox_id" uuid not null, "draft_id" uuid not null, "size" bigint not null, "sha256" varchar(64) not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "mail_attachments_draft_id_index" on "mail_attachments" ("draft_id");`);
    this.addSql(`create index "mail_attachments_mailbox_id_index" on "mail_attachments" ("mailbox_id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "mail_attachments" cascade;`);
  }

}
