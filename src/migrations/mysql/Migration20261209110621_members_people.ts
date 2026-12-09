import { Migration } from '@mikro-orm/migrations';

export class Migration20261209110621_members_people extends Migration {

  override name = 'Migration20261209110621_members_people';

  override up(): void | Promise<void> {
    this.addSql(`create table \`people\` (\`id\` varchar(36) not null, \`first_name\` varchar(100) not null, \`last_name\` varchar(100) not null, \`known_as\` varchar(100) null, \`email\` varchar(254) null, \`user_id\` varchar(36) null, \`created_at\` datetime(3) not null, \`deleted_at\` datetime(3) null, \`anonymised_at\` datetime(3) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`people\` add unique \`people_user_id_unique\` (\`user_id\`);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`people\`;`);
  }

}
