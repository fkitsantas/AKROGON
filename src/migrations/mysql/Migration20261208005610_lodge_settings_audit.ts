import { Migration } from '@mikro-orm/migrations';

export class Migration20261208005610_lodge_settings_audit extends Migration {

  override name = 'Migration20261208005610_lodge_settings_audit';

  override up(): void | Promise<void> {
    this.addSql(`create table \`audit_entries\` (\`id\` varchar(36) not null, \`actor_kind\` varchar(32) not null, \`actor_id\` varchar(36) null, \`actor_name\` varchar(120) not null, \`office_id\` varchar(36) null, \`office_name\` varchar(120) null, \`action\` varchar(64) not null, \`record_type\` varchar(64) not null, \`record_id\` varchar(64) not null, \`changes\` json null, \`result\` varchar(16) not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`audit_entries\` add index \`audit_entries_created_at_index\` (\`created_at\`);`);

    this.addSql(`create table \`lodge_settings\` (\`slot\` smallint unsigned not null, \`version\` int not null, \`lodge_name\` varchar(120) not null, \`lodge_number\` varchar(16) not null, \`jurisdiction\` varchar(120) not null, \`currency\` varchar(3) not null, \`financial_year_start_month\` smallint not null, \`financial_year_start_day\` smallint not null, \`timezone\` varchar(64) not null, \`date_format\` varchar(16) not null, \`language\` varchar(8) not null, \`updated_at\` datetime(3) not null, primary key (\`slot\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);

    this.addSql(`alter table \`lodge_settings\` add constraint \`lodge_settings_one_row\` check (slot = 1);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`audit_entries\`;`);
    this.addSql(`drop table if exists \`lodge_settings\`;`);
  }

}
