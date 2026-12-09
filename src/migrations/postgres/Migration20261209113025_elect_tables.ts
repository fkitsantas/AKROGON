import { Migration } from '@mikro-orm/migrations';

export class Migration20261209113025_elect_tables extends Migration {

  override name = 'Migration20261209113025_elect_tables';

  override up(): void | Promise<void> {
    this.addSql(`create table "installation_chairs" ("id" uuid not null, "plan_id" uuid not null, "office_id" uuid not null, "choice" varchar(16) not null, "elect_user_id" uuid null, "elect_email" varchar(120) not null, "elected_meeting_id" uuid null, "elected_how" varchar(12) null, "dispensation_note" varchar(300) null, "previous_user_id" uuid null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "installation_chairs_plan_id_index" on "installation_chairs" ("plan_id");`);
    this.addSql(`alter table "installation_chairs" add constraint "installation_chairs_unique" unique ("plan_id", "office_id");`);

    this.addSql(`create table "installation_items" ("id" uuid not null, "plan_id" uuid not null, "office_id" uuid not null, "seat" smallint not null default 1, "outcome" varchar(8) null, "email" varchar(120) null, "revision" smallint not null default 0, "transfer_id" uuid null, "record_only" boolean not null default false, "applied_assignment_id" uuid null, "updated_by" uuid not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "installation_items_plan_id_index" on "installation_items" ("plan_id");`);
    this.addSql(`alter table "installation_items" add constraint "installation_items_unique" unique ("plan_id", "office_id", "seat");`);

    this.addSql(`create table "installation_mails" ("id" uuid not null, "plan_id" uuid not null, "item_id" uuid not null, "kind" varchar(12) not null, "email" varchar(120) not null, "revision" smallint not null, "seq" smallint not null default 1, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "installation_mails_plan_id_index" on "installation_mails" ("plan_id");`);
    this.addSql(`alter table "installation_mails" add constraint "installation_mails_unique" unique ("item_id", "kind", "revision", "seq");`);

    this.addSql(`create table "installation_plans" ("id" uuid not null, "body" varchar(8) not null, "state" varchar(12) not null, "open_marker" smallint null, "meeting_id" uuid null, "effective_at" timestamptz(3) null, "group_id" uuid null, "principals_appoint" boolean not null default false, "set_by" uuid not null, "set_by_office" uuid null, "reason" varchar(200) null, "confirmed_by" uuid null, "confirmed_at" timestamptz(3) null, "done_at" timestamptz(3) null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "installation_plans" add constraint "installation_plans_open" unique ("body", "open_marker");`);

    this.addSql(`alter table "offices" add "head_marker" smallint null;`);
    this.addSql(`alter table "offices" add constraint "offices_head_unique" unique ("body", "role", "head_marker");`);
    this.addSql(`alter table "offices" add constraint "offices_head_marker" check (head_marker is null or (head_marker = 1 and archived_at is null and role is not null and role in ('master', 'first-principal')));`);

    this.addSql(`alter table "office_transfers" add "route" varchar(16) not null default 'invitation';`);
    this.addSql(`alter table "office_transfers" add constraint "office_transfers_open_status" check ((status in ('draft', 'awaiting_approval', 'invited', 'accepted', 'expired', 'arranged') and open_marker is not null and open_marker = 1) or (status in ('completed', 'rejected', 'declined', 'cancelled') and open_marker is null));`);
    this.addSql(`alter table "office_transfers" add constraint "office_transfers_route" check (route is not null and route in ('invitation', 'installation'));`);

    this.addSql(`alter table "installation_chairs" add constraint "installation_chairs_choice" check (choice is not null and choice in ('suggested', 'other', 'continues'));`);

    this.addSql(`alter table "installation_items" add constraint "installation_items_outcome" check (outcome is null or outcome in ('person', 'kept', 'vacant'));`);

    this.addSql(`alter table "installation_mails" add constraint "installation_mails_kind" check (kind is not null and kind in ('welcome', 'withdrawn', 'moved', 'cancelled'));`);

    this.addSql(`alter table "installation_plans" add constraint "installation_plans_body" check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table "installation_plans" add constraint "installation_plans_open_marker" check ((state in ('elect', 'confirmed') and open_marker is not null and open_marker = 1) or (state in ('done', 'cancelled') and open_marker is null));`);

    // Dropped last: MariaDB and MySQL do not undo a failed migration, so a stop leaves the old rule in force and nothing in it has a row with the new status.
    this.addSql(`alter table "office_transfers" drop constraint "office_transfers_open_marker";`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "installation_chairs" cascade;`);
    this.addSql(`drop table if exists "installation_items" cascade;`);
    this.addSql(`drop table if exists "installation_mails" cascade;`);
    this.addSql(`drop table if exists "installation_plans" cascade;`);

    this.addSql(`alter table "office_transfers" drop constraint "office_transfers_open_status";`);
    this.addSql(`alter table "office_transfers" drop constraint "office_transfers_route";`);
    this.addSql(`alter table "office_transfers" drop column "route";`);
    this.addSql(`alter table "office_transfers" add constraint "office_transfers_open_marker" check ((status in ('draft', 'awaiting_approval', 'invited', 'accepted', 'expired') and open_marker is not null and open_marker = 1) or (status in ('completed', 'rejected', 'declined', 'cancelled') and open_marker is null));`);

    this.addSql(`alter table "offices" drop constraint "offices_head_unique";`);
    this.addSql(`alter table "offices" drop constraint "offices_head_marker";`);
    this.addSql(`alter table "offices" drop column "head_marker";`);
  }

}
