import { Migration } from '@mikro-orm/migrations';

export class Migration20261208081507_sign_in extends Migration {

  override name = 'Migration20261208081507_sign_in';

  override up(): void | Promise<void> {
    this.addSql(`create table "offices" ("id" uuid not null, "name" varchar(120) not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "offices" add constraint "offices_name_unique" unique ("name");`);

    this.addSql(`create table "office_assignments" ("id" uuid not null, "office_id" uuid not null, "user_id" uuid not null, "started_at" timestamptz(3) not null, "ended_at" timestamptz(3) null, "active_marker" smallint null, primary key ("id"));`);
    this.addSql(`create index "office_assignments_user_id_index" on "office_assignments" ("user_id");`);
    this.addSql(`alter table "office_assignments" add constraint "office_assignments_office_id_active_marker_unique" unique ("office_id", "active_marker");`);

    this.addSql(`create table "sessions" ("id" uuid not null, "user_id" uuid not null, "token_hash" varchar(64) not null, "created_at" timestamptz(3) not null, "last_seen_at" timestamptz(3) not null, "expires_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "sessions" add constraint "sessions_token_hash_unique" unique ("token_hash");`);
    this.addSql(`create index "sessions_user_id_index" on "sessions" ("user_id");`);
    this.addSql(`create index "sessions_expires_at_index" on "sessions" ("expires_at");`);

    this.addSql(`create table "sign_in_challenges" ("id" uuid not null, "email" varchar(254) not null, "code_hash" varchar(64) not null, "browser_hash" varchar(64) not null, "attempts_left" smallint not null, "counted" boolean not null, "expires_at" timestamptz(3) not null, "consumed_at" timestamptz(3) null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "sign_in_challenges_browser_hash_index" on "sign_in_challenges" ("browser_hash");`);
    this.addSql(`create index "sign_in_challenges_email_created_at_index" on "sign_in_challenges" ("email", "created_at");`);
    this.addSql(`create index "sign_in_challenges_created_at_index" on "sign_in_challenges" ("created_at");`);

    this.addSql(`create table "sign_in_gate" ("slot" smallint not null, "turns" int not null, primary key ("slot"));`);

    this.addSql(`create table "users" ("id" uuid not null, "email" varchar(254) not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "users" add constraint "users_email_unique" unique ("email");`);

    this.addSql(`alter table "office_assignments" add constraint "office_assignments_active_marker" check ((ended_at is null and active_marker = 1) or (ended_at is not null and active_marker is null));`);

    this.addSql(`alter table "sign_in_gate" add constraint "sign_in_gate_one_row" check (slot = 1);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "offices" cascade;`);
    this.addSql(`drop table if exists "office_assignments" cascade;`);
    this.addSql(`drop table if exists "sessions" cascade;`);
    this.addSql(`drop table if exists "sign_in_challenges" cascade;`);
    this.addSql(`drop table if exists "sign_in_gate" cascade;`);
    this.addSql(`drop table if exists "users" cascade;`);
  }

}
