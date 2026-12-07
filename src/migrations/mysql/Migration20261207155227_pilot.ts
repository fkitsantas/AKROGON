import { Migration } from '@mikro-orm/migrations';

export class Migration20261207155227_pilot extends Migration {

  override name = 'Migration20261207155227_pilot';

  override up(): void | Promise<void> {
    this.addSql(`create table \`pilot_events\` (\`id\` varchar(36) not null, \`kind\` varchar(32) not null, \`process_id\` varchar(64) not null, \`detail\` json not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
  }

}
