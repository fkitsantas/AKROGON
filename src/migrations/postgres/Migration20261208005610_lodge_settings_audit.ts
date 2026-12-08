import { Migration } from '@mikro-orm/migrations';

export class Migration20261208005610_lodge_settings_audit extends Migration {

  override name = 'Migration20261208005610_lodge_settings_audit';

  override up(): void | Promise<void> {
    this.addSql(`create table "audit_entries" ("id" uuid not null, "actor_kind" varchar(32) not null, "actor_id" uuid null, "actor_name" varchar(120) not null, "office_id" uuid null, "office_name" varchar(120) null, "action" varchar(64) not null, "record_type" varchar(64) not null, "record_id" varchar(64) not null, "changes" jsonb null, "result" varchar(16) not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "audit_entries_created_at_index" on "audit_entries" ("created_at");`);

    this.addSql(`create table "lodge_settings" ("slot" smallint not null, "version" int not null, "lodge_name" varchar(120) not null, "lodge_number" varchar(16) not null, "jurisdiction" varchar(120) not null, "currency" varchar(3) not null, "financial_year_start_month" smallint not null, "financial_year_start_day" smallint not null, "timezone" varchar(64) not null, "date_format" varchar(16) not null, "language" varchar(8) not null, "updated_at" timestamptz(3) not null, primary key ("slot"));`);

    this.addSql(`alter table "lodge_settings" add constraint "lodge_settings_one_row" check (slot = 1);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "audit_entries" cascade;`);
    this.addSql(`drop table if exists "lodge_settings" cascade;`);
  }

}
