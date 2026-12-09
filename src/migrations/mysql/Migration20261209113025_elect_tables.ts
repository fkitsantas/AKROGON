import { Migration } from '@mikro-orm/migrations';

export class Migration20261209113025_elect_tables extends Migration {

  override name = 'Migration20261209113025_elect_tables';

  override up(): void | Promise<void> {
    this.addSql(`create table \`installation_chairs\` (\`id\` varchar(36) not null, \`plan_id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`choice\` varchar(16) not null, \`elect_user_id\` varchar(36) null, \`elect_email\` varchar(120) not null, \`elected_meeting_id\` varchar(36) null, \`elected_how\` varchar(12) null, \`dispensation_note\` varchar(300) null, \`previous_user_id\` varchar(36) null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`installation_chairs\` add index \`installation_chairs_plan_id_index\` (\`plan_id\`);`);
    this.addSql(`alter table \`installation_chairs\` add unique \`installation_chairs_unique\` (\`plan_id\`, \`office_id\`);`);

    this.addSql(`create table \`installation_items\` (\`id\` varchar(36) not null, \`plan_id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`seat\` smallint not null default 1, \`outcome\` varchar(8) null, \`email\` varchar(120) null, \`revision\` smallint not null default 0, \`transfer_id\` varchar(36) null, \`record_only\` tinyint(1) not null default false, \`applied_assignment_id\` varchar(36) null, \`updated_by\` varchar(36) not null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`installation_items\` add index \`installation_items_plan_id_index\` (\`plan_id\`);`);
    this.addSql(`alter table \`installation_items\` add unique \`installation_items_unique\` (\`plan_id\`, \`office_id\`, \`seat\`);`);

    this.addSql(`create table \`installation_mails\` (\`id\` varchar(36) not null, \`plan_id\` varchar(36) not null, \`item_id\` varchar(36) not null, \`kind\` varchar(12) not null, \`email\` varchar(120) not null, \`revision\` smallint not null, \`seq\` smallint not null default 1, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`installation_mails\` add index \`installation_mails_plan_id_index\` (\`plan_id\`);`);
    this.addSql(`alter table \`installation_mails\` add unique \`installation_mails_unique\` (\`item_id\`, \`kind\`, \`revision\`, \`seq\`);`);

    this.addSql(`create table \`installation_plans\` (\`id\` varchar(36) not null, \`body\` varchar(8) not null, \`state\` varchar(12) not null, \`open_marker\` smallint null, \`meeting_id\` varchar(36) null, \`effective_at\` datetime(3) null, \`group_id\` varchar(36) null, \`principals_appoint\` tinyint(1) not null default false, \`set_by\` varchar(36) not null, \`set_by_office\` varchar(36) null, \`reason\` varchar(200) null, \`confirmed_by\` varchar(36) null, \`confirmed_at\` datetime(3) null, \`done_at\` datetime(3) null, \`created_at\` datetime(3) not null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`installation_plans\` add unique \`installation_plans_open\` (\`body\`, \`open_marker\`);`);

    this.addSql(`alter table \`offices\` add \`head_marker\` smallint null;`);
    this.addSql(`alter table \`offices\` add unique \`offices_head_unique\` (\`body\`, \`role\`, \`head_marker\`);`);
    this.addSql(`alter table \`offices\` add constraint \`offices_head_marker\` check (head_marker is null or (head_marker = 1 and archived_at is null and role is not null and role in ('master', 'first-principal')));`);

    this.addSql(`alter table \`office_transfers\` add \`route\` varchar(16) not null default 'invitation';`);
    this.addSql(`alter table \`office_transfers\` add constraint \`office_transfers_open_status\` check ((status in ('draft', 'awaiting_approval', 'invited', 'accepted', 'expired', 'arranged') and open_marker is not null and open_marker = 1) or (status in ('completed', 'rejected', 'declined', 'cancelled') and open_marker is null));`);
    this.addSql(`alter table \`office_transfers\` add constraint \`office_transfers_route\` check (route is not null and route in ('invitation', 'installation'));`);

    this.addSql(`alter table \`installation_chairs\` add constraint \`installation_chairs_choice\` check (choice is not null and choice in ('suggested', 'other', 'continues'));`);

    this.addSql(`alter table \`installation_items\` add constraint \`installation_items_outcome\` check (outcome is null or outcome in ('person', 'kept', 'vacant'));`);

    this.addSql(`alter table \`installation_mails\` add constraint \`installation_mails_kind\` check (kind is not null and kind in ('welcome', 'withdrawn', 'moved', 'cancelled'));`);

    this.addSql(`alter table \`installation_plans\` add constraint \`installation_plans_body\` check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table \`installation_plans\` add constraint \`installation_plans_open_marker\` check ((state in ('elect', 'confirmed') and open_marker is not null and open_marker = 1) or (state in ('done', 'cancelled') and open_marker is null));`);

    // Dropped last: MariaDB and MySQL do not undo a failed migration, so a stop leaves the old rule in force and nothing in it has a row with the new status.
    this.addSql(`alter table \`office_transfers\` drop constraint \`office_transfers_open_marker\`;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`installation_chairs\`;`);
    this.addSql(`drop table if exists \`installation_items\`;`);
    this.addSql(`drop table if exists \`installation_mails\`;`);
    this.addSql(`drop table if exists \`installation_plans\`;`);

    this.addSql(`alter table \`office_transfers\` drop constraint \`office_transfers_open_status\`;`);
    this.addSql(`alter table \`office_transfers\` drop constraint \`office_transfers_route\`;`);
    this.addSql(`alter table \`office_transfers\` drop column \`route\`;`);
    this.addSql(`alter table \`office_transfers\` add constraint \`office_transfers_open_marker\` check ((status in ('draft', 'awaiting_approval', 'invited', 'accepted', 'expired') and open_marker is not null and open_marker = 1) or (status in ('completed', 'rejected', 'declined', 'cancelled') and open_marker is null));`);

    this.addSql(`alter table \`offices\` drop index \`offices_head_unique\`;`);
    this.addSql(`alter table \`offices\` drop constraint \`offices_head_marker\`;`);
    this.addSql(`alter table \`offices\` drop column \`head_marker\`;`);
  }

}
