import { Migration } from '@mikro-orm/migrations';

export class Migration20261210124459_lodge_year extends Migration {

  override name = 'Migration20261210124459_lodge_year';

  override up(): void | Promise<void> {
    this.addSql(`create table "lodge_year_dates" ("id" uuid not null, "body" varchar(8) not null, "kind" varchar(16) not null, "month" smallint not null, "day" smallint not null, "lead_days" smallint not null default 30, "set_by" uuid not null, "set_by_office" uuid null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "lodge_year_dates" add constraint "lodge_year_dates_body_kind" unique ("body", "kind");`);

    this.addSql(`create table "lodge_year_reminders" ("id" uuid not null, "date_id" uuid not null, "body" varchar(8) not null, "kind" varchar(16) not null, "occurs_on" varchar(10) not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "lodge_year_reminders" add constraint "lodge_year_reminders_once" unique ("body", "kind", "occurs_on");`);

    this.addSql(`alter table "lodge_year_dates" add constraint "lodge_year_dates_body" check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table "lodge_year_dates" add constraint "lodge_year_dates_kind" check (kind is not null and kind in ('election', 'installation', 'year_end', 'accounts'));`);
    this.addSql(`alter table "lodge_year_dates" add constraint "lodge_year_dates_month" check (month is not null and month >= 1 and month <= 12);`);
    this.addSql(`alter table "lodge_year_dates" add constraint "lodge_year_dates_day" check (day is not null and day >= 1 and day <= 31);`);
    this.addSql(`alter table "lodge_year_dates" add constraint "lodge_year_dates_lead" check (lead_days is not null and lead_days >= 0 and lead_days <= 120);`);

    this.addSql(`alter table "lodge_year_reminders" add constraint "lodge_year_reminders_body" check (body is not null and body in ('lodge', 'chapter'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "lodge_year_dates" cascade;`);
    this.addSql(`drop table if exists "lodge_year_reminders" cascade;`);
  }

}
