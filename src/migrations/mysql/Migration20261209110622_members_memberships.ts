import { Migration } from '@mikro-orm/migrations';

export class Migration20261209110622_members_memberships extends Migration {

  override name = 'Migration20261209110622_members_memberships';

  override up(): void | Promise<void> {
    this.addSql(`create table \`memberships\` (\`id\` varchar(36) not null, \`person_id\` varchar(36) not null, \`body\` varchar(8) not null, \`membership_number\` varchar(32) null, \`current_status\` varchar(16) not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`memberships\` add index \`memberships_body_current_status_index\` (\`body\`, \`current_status\`);`);
    this.addSql(`alter table \`memberships\` add unique \`memberships_person_body\` (\`person_id\`, \`body\`);`);

    this.addSql(`alter table \`memberships\` add constraint \`memberships_body\` check (body is not null and body in ('lodge', 'chapter'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`memberships\`;`);
  }

}
