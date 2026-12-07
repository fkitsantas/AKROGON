import { Migration } from '@mikro-orm/migrations';

export class Migration20261207152914_init extends Migration {

  override name = 'Migration20261207152914_init';

  override up(): void | Promise<void> {
    this.addSql(`create table "jobs" ("id" uuid not null, "idempotency_key" varchar(191) not null, "status" varchar(16) not null default 'queued', "claim_token" uuid null, "run_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "jobs" add constraint "jobs_idempotency_key_unique" unique ("idempotency_key");`);
    this.addSql(`create index "jobs_status_run_at_index" on "jobs" ("status", "run_at");`);

    this.addSql(`create table "offices" ("id" uuid not null, "name" varchar(200) not null, "email" varchar(191) not null, "fee_minor" bigint not null, "enabled" boolean not null, "settings" jsonb not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "offices" add constraint "offices_email_unique" unique ("email");`);

    this.addSql(`create table "office_assignments" ("id" uuid not null, "office_id" uuid not null, "holder_id" uuid not null, "active_key" uuid null, "started_at" timestamptz(3) not null, "ended_at" timestamptz(3) null, primary key ("id"));`);
    this.addSql(`alter table "office_assignments" add constraint "office_assignments_active_key_unique" unique ("active_key");`);
    this.addSql(`alter table "office_assignments" add constraint "ck_active_key" check ((ended_at is null and active_key is not null) or (ended_at is not null and active_key is null));`);

    this.addSql(`alter table "office_assignments" add constraint "office_assignments_office_id_foreign" foreign key ("office_id") references "offices" ("id");`);
  }

}
