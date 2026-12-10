import { Migration } from '@mikro-orm/migrations';

export class Migration20261210163739_presence extends Migration {

  override name = 'Migration20261210163739_presence';

  override up(): void | Promise<void> {
    this.addSql(`create table \`presence\` (\`user_id\` varchar(36) not null, \`seen_at\` datetime(3) null, \`appear_offline\` tinyint(1) not null default false, primary key (\`user_id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`presence\` add index \`presence_seen_at_index\` (\`seen_at\`);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`presence\`;`);
  }

}
