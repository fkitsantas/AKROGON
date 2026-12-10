import { Migration } from '@mikro-orm/migrations';

export class Migration20261210131122_mail_revisions extends Migration {

  override name = 'Migration20261210131122_mail_revisions';

  override up(): void | Promise<void> {
    this.addSql(`create table \`mail_draft_revisions\` (\`id\` varchar(36) not null, \`draft_id\` varchar(36) not null, \`revision\` int not null, \`event\` varchar(9) not null, \`by_user_id\` varchar(36) not null, \`by_office_id\` varchar(36) not null, \`content\` text not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`mail_draft_revisions\` add index \`mail_draft_revisions_draft_id_created_at_index\` (\`draft_id\`, \`created_at\`);`);

    this.addSql(`alter table \`mailbox_messages\` add \`automatic\` tinyint(1) not null default false;`);

    this.addSql(`alter table \`mail_draft_revisions\` add constraint \`mail_draft_revisions_event\` check (event is not null and event in ('submitted', 'edited', 'returned', 'approved'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`mail_draft_revisions\`;`);

    this.addSql(`alter table \`mailbox_messages\` drop column \`automatic\`;`);
  }

}
