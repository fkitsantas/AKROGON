import { Migration } from '@mikro-orm/migrations';

export class Migration20261210083012_minutes extends Migration {

  override name = 'Migration20261210083012_minutes';

  override up(): void | Promise<void> {
    this.addSql(`create table \`minutes\` (\`id\` varchar(36) not null, \`body\` varchar(8) not null, \`meeting_id\` varchar(36) not null, \`min_rank\` smallint not null, \`status\` varchar(10) not null default 'draft', \`confirmed_by_meeting_id\` varchar(36) null, \`confirmed_at\` datetime(3) null, \`chair_person_id\` varchar(36) null, \`pdf_file_id\` varchar(36) null, \`created_at\` datetime(3) not null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`minutes\` add index \`minutes_body_status_index\` (\`body\`, \`status\`);`);
    this.addSql(`alter table \`minutes\` add unique \`minutes_meeting\` (\`meeting_id\`);`);

    this.addSql(`create table \`minutes_versions\` (\`id\` varchar(36) not null, \`minutes_id\` varchar(36) not null, \`number\` int not null, \`text\` text not null, \`reason\` varchar(300) null, \`author_user_id\` varchar(36) not null, \`author_name\` varchar(120) not null, \`author_office\` varchar(120) not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`minutes_versions\` add unique \`minutes_versions_number\` (\`minutes_id\`, \`number\`);`);

    this.addSql(`alter table \`minutes\` add constraint \`minutes_body\` check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table \`minutes\` add constraint \`minutes_status\` check (status is not null and status in ('draft', 'confirmed'));`);
    this.addSql(`alter table \`minutes\` add constraint \`minutes_min_rank\` check (min_rank is not null and min_rank between 1 and 4);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`minutes\`;`);
    this.addSql(`drop table if exists \`minutes_versions\`;`);
  }

}
