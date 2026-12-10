import { Migration } from '@mikro-orm/migrations';

export class Migration20261210083012_minutes extends Migration {

  override name = 'Migration20261210083012_minutes';

  override up(): void | Promise<void> {
    this.addSql(`create table "minutes" ("id" uuid not null, "body" varchar(8) not null, "meeting_id" uuid not null, "min_rank" smallint not null, "status" varchar(10) not null default 'draft', "confirmed_by_meeting_id" uuid null, "confirmed_at" timestamptz(3) null, "chair_person_id" uuid null, "pdf_file_id" uuid null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "minutes_body_status_index" on "minutes" ("body", "status");`);
    this.addSql(`alter table "minutes" add constraint "minutes_meeting" unique ("meeting_id");`);

    this.addSql(`create table "minutes_versions" ("id" uuid not null, "minutes_id" uuid not null, "number" int not null, "text" text not null, "reason" varchar(300) null, "author_user_id" uuid not null, "author_name" varchar(120) not null, "author_office" varchar(120) not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "minutes_versions" add constraint "minutes_versions_number" unique ("minutes_id", "number");`);

    this.addSql(`alter table "minutes" add constraint "minutes_body" check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table "minutes" add constraint "minutes_status" check (status is not null and status in ('draft', 'confirmed'));`);
    this.addSql(`alter table "minutes" add constraint "minutes_min_rank" check (min_rank is not null and min_rank between 1 and 4);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "minutes" cascade;`);
    this.addSql(`drop table if exists "minutes_versions" cascade;`);
  }

}
