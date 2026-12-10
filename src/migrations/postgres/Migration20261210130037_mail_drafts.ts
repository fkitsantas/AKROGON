import { Migration } from '@mikro-orm/migrations';

export class Migration20261210130037_mail_drafts extends Migration {

  override name = 'Migration20261210130037_mail_drafts';

  override up(): void | Promise<void> {
    this.addSql(`create table "mail_drafts" ("id" uuid not null, "mailbox_id" uuid not null, "thread_id" uuid null, "author_user_id" uuid not null, "author_office_id" uuid not null, "state" varchar(9) not null default 'editing', "revision" int not null default 1, "content" text not null, "content_hash" varchar(64) not null, "note" text null, "approved_by" uuid null, "approved_revision" int null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "mail_drafts_mailbox_id_state_index" on "mail_drafts" ("mailbox_id", "state");`);
    this.addSql(`create index "mail_drafts_mailbox_id_author_office_id_index" on "mail_drafts" ("mailbox_id", "author_office_id");`);

    this.addSql(`create table "mail_outbox" ("id" uuid not null, "draft_id" uuid not null, "mailbox_id" uuid not null, "status" varchar(9) not null default 'queued', "message_id" varchar(255) not null, "sent_date" timestamptz(3) not null, "not_before" timestamptz(3) not null, "content_hash" varchar(64) not null, "approved_by" uuid not null, "attempts" int not null default 0, "claim_token" uuid null, "active_marker" smallint null, "last_error" varchar(32) null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "mail_outbox_mailbox_id_status_index" on "mail_outbox" ("mailbox_id", "status");`);
    this.addSql(`alter table "mail_outbox" add constraint "mail_outbox_live" unique ("draft_id", "active_marker");`);

    this.addSql(`alter table "mailbox_messages" add "message_id" varchar(998) null;`);

    this.addSql(`alter table "mail_drafts" add constraint "mail_drafts_state" check (state is not null and state in ('editing', 'submitted', 'returned', 'approved', 'held', 'sending', 'sent', 'uncertain', 'failed', 'withdrawn'));`);

    this.addSql(`alter table "mail_outbox" add constraint "mail_outbox_status" check (status is not null and status in ('queued', 'held', 'sending', 'sent', 'uncertain', 'failed', 'withdrawn'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "mail_drafts" cascade;`);
    this.addSql(`drop table if exists "mail_outbox" cascade;`);

    this.addSql(`alter table "mailbox_messages" drop column "message_id";`);
  }

}
