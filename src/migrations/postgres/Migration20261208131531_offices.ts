import { Migration } from '@mikro-orm/migrations';

export class Migration20261208131531_offices extends Migration {

  override name = 'Migration20261208131531_offices';

  override up(): void | Promise<void> {
    this.addSql(`create table "handover_items" ("id" uuid not null, "transfer_id" uuid not null, "title" varchar(200) not null, "required" boolean not null default false, "sort_order" int not null default 0, "completed_by" uuid null, "completed_at" timestamptz(3) null, "accepted_risk_by" uuid null, "note" text null, primary key ("id"));`);
    this.addSql(`create index "handover_items_transfer_id_index" on "handover_items" ("transfer_id");`);

    this.addSql(`create table "invitations" ("id" uuid not null, "token_hash" varchar(64) not null, "email" varchar(254) not null, "purpose" varchar(32) not null, "subject_id" uuid null, "expires_at" timestamptz(3) not null, "used_at" timestamptz(3) null, "created_by" uuid not null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "invitations" add constraint "invitations_token_hash_unique" unique ("token_hash");`);
    this.addSql(`create index "invitations_email_index" on "invitations" ("email");`);
    this.addSql(`create index "invitations_expires_at_index" on "invitations" ("expires_at");`);

    this.addSql(`create table "notices" ("id" uuid not null, "user_id" uuid not null, "kind" varchar(48) not null, "office_id" uuid null, "office_name" varchar(120) null, "record_type" varchar(64) null, "record_id" varchar(64) null, "created_at" timestamptz(3) not null, "read_at" timestamptz(3) null, primary key ("id"));`);
    this.addSql(`create index "notices_user_id_read_at_created_at_index" on "notices" ("user_id", "read_at", "created_at");`);

    this.addSql(`create table "office_permissions" ("id" uuid not null, "office_id" uuid not null, "capacity" varchar(16) not null, "permission" varchar(64) not null, primary key ("id"));`);
    this.addSql(`alter table "office_permissions" add constraint "office_permissions_unique" unique ("office_id", "capacity", "permission");`);

    this.addSql(`create table "office_tasks" ("id" uuid not null, "office_id" uuid not null, "title" varchar(200) not null, "notes" text null, "due_at" timestamptz(3) null, "status" varchar(16) not null default 'open', "created_by" uuid not null, "created_by_office" uuid null, "created_at" timestamptz(3) not null, "completed_by" uuid null, "completed_at" timestamptz(3) null, "updated_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`create index "office_tasks_office_id_status_index" on "office_tasks" ("office_id", "status");`);

    this.addSql(`create table "office_transfers" ("id" uuid not null, "office_id" uuid not null, "group_id" uuid null, "outgoing_assignment_id" uuid null, "incoming_email" varchar(120) not null, "incoming_user_id" uuid null, "capacity" varchar(16) not null default 'holder', "seat" smallint not null default 1, "status" varchar(24) not null, "open_marker" smallint null, "policy" jsonb null, "effective_at" timestamptz(3) null, "invitation_seq" smallint not null default 0, "invitation_requested_at" timestamptz(3) null, "accepted_at" timestamptz(3) null, "held_at" timestamptz(3) null, "created_by" uuid not null, "created_by_office" uuid null, "created_at" timestamptz(3) not null, "updated_at" timestamptz(3) not null, "completed_at" timestamptz(3) null, primary key ("id"));`);
    this.addSql(`create index "office_transfers_office_id_status_index" on "office_transfers" ("office_id", "status");`);
    this.addSql(`create index "office_transfers_status_effective_at_index" on "office_transfers" ("status", "effective_at");`);
    this.addSql(`create index "office_transfers_group_id_index" on "office_transfers" ("group_id");`);
    this.addSql(`alter table "office_transfers" add constraint "office_transfers_seat_open" unique ("office_id", "capacity", "seat", "open_marker");`);

    this.addSql(`create table "transfer_approvals" ("id" uuid not null, "transfer_id" uuid not null, "required_office_id" uuid not null, "decided_by" uuid null, "decided_office" uuid null, "decision" varchar(16) null, "replaced" boolean not null default false, "reason" varchar(500) null, "decided_at" timestamptz(3) null, primary key ("id"));`);
    this.addSql(`alter table "transfer_approvals" add constraint "transfer_approvals_unique" unique ("transfer_id", "required_office_id");`);

    this.addSql(`create table "transfer_groups" ("id" uuid not null, "name" varchar(120) not null, "effective_at" timestamptz(3) null, "status" varchar(16) not null, "created_by" uuid not null, "created_at" timestamptz(3) not null, primary key ("id"));`);

    this.addSql(`alter table "audit_entries" add "subject_office_id" uuid null;`);
    this.addSql(`create index "audit_entries_subject_office_id_index" on "audit_entries" ("subject_office_id");`);

    this.addSql(`alter table "offices" add "description" text null, add "responsibilities" text null, add "seats" smallint not null default 1, add "sort_order" int not null default 0, add "archived_at" timestamptz(3) null;`);
    this.addSql(`alter table "offices" add constraint "offices_seats" check (seats is not null and seats >= 1);`);

    this.addSql(`alter table "office_assignments" add "capacity" varchar(16) not null default 'holder', add "seat" smallint not null default 1, add "transfer_id" uuid null;`);
    this.addSql(`create index "office_assignments_transfer_id_index" on "office_assignments" ("transfer_id");`);
    this.addSql(`alter table "office_assignments" add constraint "office_assignments_seat_active" unique ("office_id", "capacity", "seat", "active_marker");`);
    this.addSql(`alter table "office_assignments" add constraint "office_assignments_marker_state" check ((ended_at is null and active_marker is not null and active_marker = 1) or (ended_at is not null and active_marker is null));`);
    this.addSql(`alter table "office_assignments" add constraint "office_assignments_capacity_seat" check (capacity is not null and capacity in ('holder', 'deputy') and seat is not null and seat >= 1);`);

    this.addSql(`alter table "office_permissions" add constraint "office_permissions_capacity" check (capacity is not null and capacity in ('holder', 'deputy'));`);

    this.addSql(`alter table "office_transfers" add constraint "office_transfers_open_marker" check ((status in ('draft', 'awaiting_approval', 'invited', 'accepted', 'expired') and open_marker is not null and open_marker = 1) or (status in ('completed', 'rejected', 'declined', 'cancelled') and open_marker is null));`);

    this.addSql(`alter table "office_assignments" drop constraint "office_assignments_office_id_active_marker_unique";`);
    this.addSql(`alter table "office_assignments" drop constraint "office_assignments_active_marker";`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "handover_items" cascade;`);
    this.addSql(`drop table if exists "invitations" cascade;`);
    this.addSql(`drop table if exists "notices" cascade;`);
    this.addSql(`drop table if exists "office_permissions" cascade;`);
    this.addSql(`drop table if exists "office_tasks" cascade;`);
    this.addSql(`drop table if exists "office_transfers" cascade;`);
    this.addSql(`drop table if exists "transfer_approvals" cascade;`);
    this.addSql(`drop table if exists "transfer_groups" cascade;`);

    this.addSql(`drop index "audit_entries_subject_office_id_index";`);
    this.addSql(`alter table "audit_entries" drop column "subject_office_id";`);

    this.addSql(`drop index "office_assignments_transfer_id_index";`);
    this.addSql(`alter table "office_assignments" drop constraint "office_assignments_seat_active";`);
    this.addSql(`alter table "office_assignments" drop constraint "office_assignments_marker_state";`);
    this.addSql(`alter table "office_assignments" drop constraint "office_assignments_capacity_seat";`);
    this.addSql(`alter table "office_assignments" drop column "capacity", drop column "seat", drop column "transfer_id";`);
    this.addSql(`alter table "office_assignments" add constraint "office_assignments_office_id_active_marker_unique" unique ("office_id", "active_marker");`);
    this.addSql(`alter table "office_assignments" add constraint "office_assignments_active_marker" check ((ended_at is null and active_marker = 1) or (ended_at is not null and active_marker is null));`);

    this.addSql(`alter table "offices" drop constraint "offices_seats";`);
    this.addSql(`alter table "offices" drop column "description", drop column "responsibilities", drop column "seats", drop column "sort_order", drop column "archived_at";`);
  }

}
