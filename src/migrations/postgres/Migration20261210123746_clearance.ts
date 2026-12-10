import { Migration } from '@mikro-orm/migrations';

export class Migration20261210123746_clearance extends Migration {

  override name = 'Migration20261210123746_clearance';

  override up(): void | Promise<void> {
    this.addSql(`create table "clearance_requests" ("id" uuid not null, "body" varchar(8) not null, "person_id" uuid not null, "requested_on" varchar(10) not null, "channel" varchar(10) not null, "status" varchar(10) not null default 'open', "open_marker" smallint null, "indebted" boolean null, "clear_to" varchar(10) null, "discharged_on" varchar(10) null, "stated_at" timestamptz(3) null, "stated_by_user_id" uuid null, "stated_by_office" varchar(120) null, "issued_at" timestamptz(3) null, "issued_by_user_id" uuid null, "issued_by_office" varchar(120) null, "issued_case" text null, "template_version" smallint null, "created_by" uuid not null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "clearance_requests_body_status_index" on "clearance_requests" ("body", "status");`);
    this.addSql(`alter table "clearance_requests" add constraint "clearance_requests_open" unique ("person_id", "body", "open_marker");`);

    this.addSql(`alter table "clearance_requests" add constraint "clearance_requests_body" check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table "clearance_requests" add constraint "clearance_requests_status" check (status is not null and status in ('open', 'withdrawn', 'issued'));`);
    this.addSql(`alter table "clearance_requests" add constraint "clearance_requests_channel" check (channel is not null and channel in ('in_person', 'letter', 'email'));`);
    this.addSql(`alter table "clearance_requests" add constraint "clearance_requests_marker_state" check ((status = 'open' and open_marker is not null and open_marker = 1) or (status <> 'open' and open_marker is null));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "clearance_requests" cascade;`);
  }

}
