import { Migration } from '@mikro-orm/migrations';

export class Migration20261212005207_mail_client_grants extends Migration {

  override name = 'Migration20261212005207_mail_client_grants';

  override up(): void | Promise<void> {
    this.addSql(`create table \`mailbox_client_grants\` (\`id\` varchar(36) not null, \`mailbox_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`active_marker\` smallint null, \`granted_by\` varchar(36) not null, \`created_at\` datetime(3) not null, \`revealed_at\` datetime(3) null, \`ended_at\` datetime(3) null, \`ended_reason\` varchar(16) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`mailbox_client_grants\` add index \`mailbox_client_grants_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`mailbox_client_grants\` add unique \`mailbox_client_grants_live\` (\`mailbox_id\`, \`user_id\`, \`active_marker\`);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`mailbox_client_grants\`;`);
  }

}
