import { Migration } from '@mikro-orm/migrations';

export class Migration20261210124341_mailbox_mail extends Migration {

  override name = 'Migration20261210124341_mailbox_mail';

  override up(): void | Promise<void> {
    this.addSql(`create table "mailbox_folders" ("id" uuid not null, "mailbox_id" uuid not null, "path" varchar(255) not null, "uid_validity" bigint null, "last_uid" bigint not null default '0', "synced_at" timestamptz(3) null, "failures" int not null default 0, primary key ("id"));`);
    this.addSql(`alter table "mailbox_folders" add constraint "mailbox_folders_path" unique ("mailbox_id", "path");`);

    this.addSql(`create table "mailbox_messages" ("id" uuid not null, "mailbox_id" uuid not null, "folder_id" uuid not null, "thread_id" uuid not null, "uid" bigint null, "seq" bigint not null, "message_id_hash" varchar(64) not null, "in_reply_to_hash" varchar(64) null, "subject" varchar(255) not null, "from_address" varchar(254) not null, "from_name" varchar(255) not null, "to_addresses" text not null, "sent_at" timestamptz(3) not null, "seen" boolean not null, "flagged" boolean not null, "size" int not null, "has_attachments" boolean not null, "preview" text null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "mailbox_messages_mailbox_id_message_id_hash_index" on "mailbox_messages" ("mailbox_id", "message_id_hash");`);
    this.addSql(`create index "mailbox_messages_thread_id_sent_at_index" on "mailbox_messages" ("thread_id", "sent_at");`);
    this.addSql(`create index "mailbox_messages_mailbox_id_sent_at_index" on "mailbox_messages" ("mailbox_id", "sent_at");`);
    this.addSql(`alter table "mailbox_messages" add constraint "mailbox_messages_uid" unique ("folder_id", "uid");`);
    this.addSql(`alter table "mailbox_messages" add constraint "mailbox_messages_seq" unique ("mailbox_id", "seq");`);

    this.addSql(`create table "mailbox_threads" ("id" uuid not null, "mailbox_id" uuid not null, "subject" varchar(255) not null, "last_message_at" timestamptz(3) not null, "message_count" int not null default 0, "visibility" varchar(7) not null default 'shared', "status" varchar(7) not null default 'open', primary key ("id"));`);
    this.addSql(`create index "mailbox_threads_mailbox_id_last_message_at_id_index" on "mailbox_threads" ("mailbox_id", "last_message_at", "id");`);

    this.addSql(`alter table "mailbox_threads" add constraint "mailbox_threads_visibility" check (visibility is not null and visibility in ('shared', 'private'));`);
    this.addSql(`alter table "mailbox_threads" add constraint "mailbox_threads_status" check (status is not null and status in ('open', 'waiting', 'done'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "mailbox_folders" cascade;`);
    this.addSql(`drop table if exists "mailbox_messages" cascade;`);
    this.addSql(`drop table if exists "mailbox_threads" cascade;`);
  }

}
