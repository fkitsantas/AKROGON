import { Migration } from '@mikro-orm/migrations';

export class Migration20261210083840_candidates extends Migration {

  override name = 'Migration20261210083840_candidates';

  override up(): void | Promise<void> {
    this.addSql(`create table "candidates" ("id" uuid not null, "body" varchar(8) not null, "first_name" varchar(100) null, "last_name" varchar(100) null, "email" varchar(254) null, "proposer_id" uuid null, "seconder_id" uuid null, "meeting_id" uuid null, "outcome" varchar(12) not null default 'pending', "decided_on" varchar(10) null, "person_id" uuid null, "created_at" timestamptz(3) not null, "created_by" uuid not null, primary key ("id"));`);
    this.addSql(`create index "candidates_body_outcome_index" on "candidates" ("body", "outcome");`);

    this.addSql(`alter table "candidates" add constraint "candidates_body" check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table "candidates" add constraint "candidates_outcome" check (outcome is not null and outcome in ('pending', 'elected', 'not_elected', 'withdrawn'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "candidates" cascade;`);
  }

}
