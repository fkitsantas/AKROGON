import { Migration } from '@mikro-orm/migrations';

export class Migration20261209073210_files extends Migration {

  override name = 'Migration20261209073210_files';

  override up(): void | Promise<void> {
    this.addSql(`create table \`files\` (\`id\` varchar(36) not null, \`body\` varchar(8) not null, \`min_rank\` smallint not null, \`title\` varchar(150) not null, \`description\` varchar(500) null, \`file_name\` varchar(100) not null, \`size\` int not null, \`sha256\` char(64) not null, \`added_by_user_id\` varchar(36) not null, \`added_by_name\` varchar(120) not null, \`added_by_office\` varchar(120) not null, \`created_at\` datetime(3) not null, \`removed_at\` datetime(3) null, \`removed_by_user_id\` varchar(36) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`files\` add index \`files_body_min_rank_removed_at_index\` (\`body\`, \`min_rank\`, \`removed_at\`);`);
    this.addSql(`alter table \`files\` add index \`files_created_at_index\` (\`created_at\`);`);

    this.addSql(`create table \`file_data\` (\`file_id\` varchar(36) not null, \`data\` mediumblob not null, primary key (\`file_id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);

    this.addSql(`alter table \`files\` add constraint \`files_min_rank\` check (min_rank is not null and min_rank between 1 and 4);`);
    this.addSql(`alter table \`files\` add constraint \`files_size\` check (size is not null and size between 1 and 3145728);`);
    this.addSql(`alter table \`files\` add constraint \`files_body\` check (body is not null and body in ('lodge', 'chapter'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`files\`;`);
    this.addSql(`drop table if exists \`file_data\`;`);
  }

}
