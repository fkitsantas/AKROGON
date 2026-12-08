import { Migration } from '@mikro-orm/migrations';

export class Migration20261208011823_jobs extends Migration {

  override name = 'Migration20261208011823_jobs';

  override up(): void | Promise<void> {
    this.addSql(`create table "jobs" ("id" uuid not null, "kind" varchar(64) not null, "payload" jsonb not null, "idempotency_key" varchar(191) not null, "status" varchar(16) not null default 'queued', "run_at" timestamptz(3) not null, "attempts" int not null default 0, "lease_token" uuid null, "lease_until" timestamptz(3) null, "error" varchar(32) null, "created_at" timestamptz(3) not null, "finished_at" timestamptz(3) null, primary key ("id"));`);
    this.addSql(`alter table "jobs" add constraint "jobs_idempotency_key_unique" unique ("idempotency_key");`);
    this.addSql(`create index "jobs_status_run_at_index" on "jobs" ("status", "run_at");`);
    this.addSql(`create index "jobs_status_finished_at_index" on "jobs" ("status", "finished_at");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "jobs" cascade;`);
  }

}
