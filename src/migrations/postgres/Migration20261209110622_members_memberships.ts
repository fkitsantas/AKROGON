import { Migration } from '@mikro-orm/migrations';

export class Migration20261209110622_members_memberships extends Migration {

  override name = 'Migration20261209110622_members_memberships';

  override up(): void | Promise<void> {
    this.addSql(`create table "memberships" ("id" uuid not null, "person_id" uuid not null, "body" varchar(8) not null, "membership_number" varchar(32) null, "current_status" varchar(16) not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "memberships_body_current_status_index" on "memberships" ("body", "current_status");`);
    this.addSql(`alter table "memberships" add constraint "memberships_person_body" unique ("person_id", "body");`);

    this.addSql(`alter table "memberships" add constraint "memberships_body" check (body is not null and body in ('lodge', 'chapter'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "memberships" cascade;`);
  }

}
