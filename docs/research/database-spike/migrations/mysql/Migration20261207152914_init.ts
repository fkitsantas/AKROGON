import { Migration } from '@mikro-orm/migrations';

export class Migration20261207152914_init extends Migration {

  override name = 'Migration20261207152914_init';

  override up(): void | Promise<void> {
    this.addSql(`create table \`jobs\` (\`id\` varchar(36) not null, \`idempotency_key\` varchar(191) not null, \`status\` varchar(16) not null default 'queued', \`claim_token\` varchar(36) null, \`run_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`jobs\` add unique \`jobs_idempotency_key_unique\` (\`idempotency_key\`);`);
    this.addSql(`alter table \`jobs\` add index \`jobs_status_run_at_index\` (\`status\`, \`run_at\`);`);

    this.addSql(`create table \`offices\` (\`id\` varchar(36) not null, \`name\` varchar(200) not null, \`email\` varchar(191) not null, \`fee_minor\` bigint not null, \`enabled\` tinyint(1) not null, \`settings\` json not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`offices\` add unique \`offices_email_unique\` (\`email\`);`);

    this.addSql(`create table \`office_assignments\` (\`id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`holder_id\` varchar(36) not null, \`active_key\` varchar(36) null, \`started_at\` datetime(3) not null, \`ended_at\` datetime(3) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`office_assignments\` add index \`office_assignments_office_id_index\` (\`office_id\`);`);
    this.addSql(`alter table \`office_assignments\` add unique \`office_assignments_active_key_unique\` (\`active_key\`);`);
    this.addSql(`alter table \`office_assignments\` add constraint \`ck_active_key\` check ((ended_at is null and active_key is not null) or (ended_at is not null and active_key is null));`);

    this.addSql(`alter table \`office_assignments\` add constraint \`office_assignments_office_id_foreign\` foreign key (\`office_id\`) references \`offices\` (\`id\`);`);
  }

}
