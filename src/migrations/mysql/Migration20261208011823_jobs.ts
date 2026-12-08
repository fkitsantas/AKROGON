import { Migration } from '@mikro-orm/migrations';

export class Migration20261208011823_jobs extends Migration {

  override name = 'Migration20261208011823_jobs';

  override up(): void | Promise<void> {
    this.addSql(`create table \`jobs\` (\`id\` varchar(36) not null, \`kind\` varchar(64) not null, \`payload\` json not null, \`idempotency_key\` varchar(191) not null, \`status\` varchar(16) not null default 'queued', \`run_at\` datetime(3) not null, \`attempts\` int not null default 0, \`lease_token\` varchar(36) null, \`lease_until\` datetime(3) null, \`error\` varchar(32) null, \`created_at\` datetime(3) not null, \`finished_at\` datetime(3) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`jobs\` add unique \`jobs_idempotency_key_unique\` (\`idempotency_key\`);`);
    this.addSql(`alter table \`jobs\` add index \`jobs_status_run_at_index\` (\`status\`, \`run_at\`);`);
    this.addSql(`alter table \`jobs\` add index \`jobs_status_finished_at_index\` (\`status\`, \`finished_at\`);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`jobs\`;`);
  }

}
