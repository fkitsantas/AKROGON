import { Migration } from '@mikro-orm/migrations';

export class Migration20261208130922_offices extends Migration {

  override name = 'Migration20261208130922_offices';

  override up(): void | Promise<void> {
    this.addSql(`create table \`handover_items\` (\`id\` varchar(36) not null, \`transfer_id\` varchar(36) not null, \`title\` varchar(200) not null, \`required\` tinyint(1) not null default false, \`sort_order\` int not null default 0, \`completed_by\` varchar(36) null, \`completed_at\` datetime(3) null, \`note\` text null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`handover_items\` add index \`handover_items_transfer_id_index\` (\`transfer_id\`);`);

    this.addSql(`create table \`invitations\` (\`id\` varchar(36) not null, \`token_hash\` varchar(64) not null, \`email\` varchar(254) not null, \`purpose\` varchar(32) not null, \`subject_id\` varchar(36) null, \`expires_at\` datetime(3) not null, \`used_at\` datetime(3) null, \`created_by\` varchar(36) not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`invitations\` add unique \`invitations_token_hash_unique\` (\`token_hash\`);`);
    this.addSql(`alter table \`invitations\` add index \`invitations_email_index\` (\`email\`);`);
    this.addSql(`alter table \`invitations\` add index \`invitations_expires_at_index\` (\`expires_at\`);`);

    this.addSql(`create table \`office_permissions\` (\`id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`capacity\` varchar(16) not null, \`permission\` varchar(64) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`office_permissions\` add unique \`office_permissions_unique\` (\`office_id\`, \`capacity\`, \`permission\`);`);

    this.addSql(`create table \`office_tasks\` (\`id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`title\` varchar(200) not null, \`notes\` text null, \`due_at\` datetime(3) null, \`status\` varchar(16) not null default 'open', \`created_by\` varchar(36) not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`office_tasks\` add index \`office_tasks_office_id_status_index\` (\`office_id\`, \`status\`);`);

    this.addSql(`create table \`office_transfers\` (\`id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`outgoing_assignment_id\` varchar(36) null, \`incoming_email\` varchar(254) not null, \`incoming_user_id\` varchar(36) null, \`capacity\` varchar(16) not null default 'holder', \`seat\` smallint not null default 1, \`status\` varchar(24) not null, \`policy\` json null, \`effective_at\` datetime(3) null, \`created_by\` varchar(36) not null, \`created_at\` datetime(3) not null, \`completed_at\` datetime(3) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`office_transfers\` add index \`office_transfers_office_id_status_index\` (\`office_id\`, \`status\`);`);
    this.addSql(`alter table \`office_transfers\` add index \`office_transfers_status_effective_at_index\` (\`status\`, \`effective_at\`);`);

    this.addSql(`create table \`transfer_approvals\` (\`id\` varchar(36) not null, \`transfer_id\` varchar(36) not null, \`required_office_id\` varchar(36) not null, \`decided_by\` varchar(36) null, \`decision\` varchar(16) null, \`reason\` varchar(500) null, \`decided_at\` datetime(3) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`transfer_approvals\` add unique \`transfer_approvals_unique\` (\`transfer_id\`, \`required_office_id\`);`);

    this.addSql(`alter table \`offices\` add \`description\` text null, add \`responsibilities\` text null, add \`seats\` smallint not null default 1, add \`sort_order\` int not null default 0, add \`archived_at\` datetime(3) null;`);
    this.addSql(`alter table \`offices\` add constraint \`offices_seats\` check (seats is not null and seats >= 1);`);

    this.addSql(`alter table \`office_assignments\` add \`capacity\` varchar(16) not null default 'holder', add \`seat\` smallint not null default 1, add \`transfer_id\` varchar(36) null;`);
    this.addSql(`alter table \`office_assignments\` add index \`office_assignments_transfer_id_index\` (\`transfer_id\`);`);
    this.addSql(`alter table \`office_assignments\` add unique \`office_assignments_seat_active\` (\`office_id\`, \`capacity\`, \`seat\`, \`active_marker\`);`);
    this.addSql(`alter table \`office_assignments\` add constraint \`office_assignments_marker_state\` check ((ended_at is null and active_marker is not null and active_marker = 1) or (ended_at is not null and active_marker is null));`);
    this.addSql(`alter table \`office_assignments\` add constraint \`office_assignments_capacity_seat\` check (capacity is not null and capacity in ('holder', 'deputy') and seat is not null and seat >= 1);`);

    this.addSql(`alter table \`office_permissions\` add constraint \`office_permissions_capacity\` check (capacity is not null and capacity in ('holder', 'deputy'));`);

    this.addSql(`alter table \`office_assignments\` drop index \`office_assignments_office_id_active_marker_unique\`;`);
    this.addSql(`alter table \`office_assignments\` drop constraint \`office_assignments_active_marker\`;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`handover_items\`;`);
    this.addSql(`drop table if exists \`invitations\`;`);
    this.addSql(`drop table if exists \`office_permissions\`;`);
    this.addSql(`drop table if exists \`office_tasks\`;`);
    this.addSql(`drop table if exists \`office_transfers\`;`);
    this.addSql(`drop table if exists \`transfer_approvals\`;`);

    this.addSql(`alter table \`office_assignments\` drop index \`office_assignments_transfer_id_index\`;`);
    this.addSql(`alter table \`office_assignments\` drop index \`office_assignments_seat_active\`;`);
    this.addSql(`alter table \`office_assignments\` drop constraint \`office_assignments_marker_state\`;`);
    this.addSql(`alter table \`office_assignments\` drop constraint \`office_assignments_capacity_seat\`;`);
    this.addSql(`alter table \`office_assignments\` drop column \`capacity\`, drop column \`seat\`, drop column \`transfer_id\`;`);
    this.addSql(`alter table \`office_assignments\` add unique \`office_assignments_office_id_active_marker_unique\` (\`office_id\`, \`active_marker\`);`);
    this.addSql(`alter table \`office_assignments\` add constraint \`office_assignments_active_marker\` check ((ended_at is null and active_marker = 1) or (ended_at is not null and active_marker is null));`);

    this.addSql(`alter table \`offices\` drop constraint \`offices_seats\`;`);
    this.addSql(`alter table \`offices\` drop column \`description\`, drop column \`responsibilities\`, drop column \`seats\`, drop column \`sort_order\`, drop column \`archived_at\`;`);
  }

}
