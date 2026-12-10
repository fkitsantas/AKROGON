import { Migration } from '@mikro-orm/migrations';

export class Migration20261210131632_mail_attachments extends Migration {

  override name = 'Migration20261210131632_mail_attachments';

  override up(): void | Promise<void> {
    this.addSql(`create table \`mail_attachments\` (\`id\` varchar(36) not null, \`mailbox_id\` varchar(36) not null, \`draft_id\` varchar(36) not null, \`size\` bigint not null, \`sha256\` varchar(64) not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`mail_attachments\` add index \`mail_attachments_draft_id_index\` (\`draft_id\`);`);
    this.addSql(`alter table \`mail_attachments\` add index \`mail_attachments_mailbox_id_index\` (\`mailbox_id\`);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`mail_attachments\`;`);
  }

}
