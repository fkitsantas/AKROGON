import { Migration } from '@mikro-orm/migrations';

export class Migration20261210084311_summons extends Migration {

  override name = 'Migration20261210084311_summons';

  override up(): void | Promise<void> {
    this.addSql(`create table "meeting_attendance" ("id" uuid not null, "meeting_id" uuid not null, "person_id" uuid null, "visitor_name" varchar(120) null, "visitor_lodge" varchar(150) null, "recorded_by" uuid not null, "recorded_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "meeting_attendance_meeting_id_index" on "meeting_attendance" ("meeting_id");`);

    this.addSql(`create table "meeting_recipients" ("id" uuid not null, "meeting_id" uuid not null, "person_id" uuid not null, "token_hash" varchar(64) null, "expires_at" timestamptz(3) null, "mailed_at" timestamptz(3) null, "send_seq" int not null default 1, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "meeting_recipients" add constraint "meeting_recipients_person" unique ("meeting_id", "person_id");`);
    this.addSql(`alter table "meeting_recipients" add constraint "meeting_recipients_token" unique ("token_hash");`);

    this.addSql(`create table "meeting_replies" ("id" uuid not null, "meeting_id" uuid not null, "person_id" uuid not null, "attending" varchar(3) not null, "dining" boolean null, "guests" smallint not null default 0, "guest_note" varchar(200) null, "via" varchar(6) not null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "meeting_replies" add constraint "meeting_replies_person" unique ("meeting_id", "person_id");`);

    this.addSql(`create table "meeting_summons" ("id" uuid not null, "meeting_id" uuid not null, "body" varchar(8) not null, "business" text null, "dining_offered" boolean not null default false, "dining_details" varchar(300) null, "dining_price" bigint null, "reply_by" timestamptz(3) null, "revision" int not null default 1, "sent_at" timestamptz(3) null, "sent_by" uuid null, "created_by" uuid not null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "meeting_summons" add constraint "meeting_summons_meeting" unique ("meeting_id");`);

    this.addSql(`alter table "meeting_attendance" add constraint "meeting_attendance_who" check ((person_id is not null and visitor_name is null and visitor_lodge is null) or (person_id is null and visitor_name is not null));`);

    this.addSql(`alter table "meeting_replies" add constraint "meeting_replies_attending" check (attending is not null and attending in ('yes', 'no'));`);
    this.addSql(`alter table "meeting_replies" add constraint "meeting_replies_via" check (via is not null and via in ('link', 'app', 'office'));`);
    this.addSql(`alter table "meeting_replies" add constraint "meeting_replies_guests" check (guests >= 0 and guests <= 10);`);

    this.addSql(`alter table "meeting_summons" add constraint "meeting_summons_price" check (dining_price is null or dining_price >= 0);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "meeting_attendance" cascade;`);
    this.addSql(`drop table if exists "meeting_recipients" cascade;`);
    this.addSql(`drop table if exists "meeting_replies" cascade;`);
    this.addSql(`drop table if exists "meeting_summons" cascade;`);
  }

}
