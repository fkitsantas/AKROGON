import { Migration } from '@mikro-orm/migrations';

export class Migration20261209134717_files_uploads extends Migration {

  override name = 'Migration20261209134717_files_uploads';

  override up(): void | Promise<void> {
    this.addSql(`create table \`file_uploads\` (\`id\` varchar(36) not null, \`body\` varchar(8) not null, \`actor_user_id\` varchar(36) not null, \`min_rank\` smallint not null, \`title\` varchar(150) not null, \`description\` varchar(500) null, \`file_name\` varchar(100) not null, \`declared_size\` bigint not null, \`part_size\` int not null, \`parts_total\` int not null, \`state\` varchar(10) not null, \`reserved\` bigint not null, \`expires_at\` datetime(3) not null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`file_uploads\` add index \`file_uploads_state_expires_at_index\` (\`state\`, \`expires_at\`);`);

    this.addSql(`create table \`file_upload_parts\` (\`upload_id\` varchar(36) not null, \`n\` int unsigned not null, \`size\` int not null, \`sha256\` char(64) not null, primary key (\`upload_id\`, \`n\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);

    this.addSql(`alter table \`installation_settings\` add \`files_quota_bytes\` bigint null;`);

    this.addSql(`alter table \`file_uploads\` add constraint \`file_uploads_state\` check (state is not null and state in ('open', 'finishing', 'done', 'aborted'));`);
    this.addSql(`alter table \`file_uploads\` add constraint \`file_uploads_min_rank\` check (min_rank is not null and min_rank between 1 and 4);`);
    this.addSql(`alter table \`file_uploads\` add constraint \`file_uploads_size\` check (declared_size is not null and declared_size between 1 and 157286400);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`file_uploads\`;`);
    this.addSql(`drop table if exists \`file_upload_parts\`;`);

    this.addSql(`alter table \`installation_settings\` drop column \`files_quota_bytes\`;`);
  }

}
