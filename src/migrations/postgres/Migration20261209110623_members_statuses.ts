import { Migration } from '@mikro-orm/migrations';

export class Migration20261209110623_members_statuses extends Migration {

  override name = 'Migration20261209110623_members_statuses';

  override up(): void | Promise<void> {
    this.addSql(`create table "membership_statuses" ("id" uuid not null, "membership_id" uuid not null, "status" varchar(16) not null, "starts_on" varchar(10) not null, "ends_on" varchar(10) null, "reason_code" varchar(24) null, "active_marker" smallint null, "set_by_user_id" uuid not null, "set_by_name" varchar(120) not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "membership_statuses" add constraint "membership_statuses_active" unique ("membership_id", "active_marker");`);

    this.addSql(`alter table "membership_statuses" add constraint "membership_statuses_marker_state" check ((ends_on is null and active_marker is not null and active_marker = 1) or (ends_on is not null and active_marker is null));`);
    this.addSql(`alter table "membership_statuses" add constraint "membership_statuses_status" check (status is not null and status in ('active', 'suspended', 'resigned', 'ceased', 'excluded', 'deceased', 'transferred_out', 'honorary'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "membership_statuses" cascade;`);
  }

}
