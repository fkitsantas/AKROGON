import { Migration } from '@mikro-orm/migrations';

export class Migration20261210123345_mailboxes extends Migration {

  override name = 'Migration20261210123345_mailboxes';

  override up(): void | Promise<void> {
    this.addSql(`create table \`mailboxes\` (\`id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`address\` varchar(254) not null, \`imap_host\` varchar(253) not null, \`imap_port\` int not null, \`smtp_host\` varchar(253) not null, \`smtp_port\` int not null, \`username\` varchar(254) not null, \`auth_type\` varchar(10) not null default 'password', \`credential\` text not null, \`status\` varchar(8) not null default 'active', \`last_tested_at\` datetime(3) null, \`created_by\` varchar(36) not null, \`created_at\` datetime(3) not null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`mailboxes\` add index \`mailboxes_office_id_index\` (\`office_id\`);`);
    this.addSql(`alter table \`mailboxes\` add unique \`mailboxes_office_address\` (\`office_id\`, \`address\`);`);

    this.addSql(`create table \`mailbox_grants\` (\`id\` varchar(36) not null, \`mailbox_id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`level\` smallint not null, \`active_marker\` smallint null, \`granted_by\` varchar(36) not null, \`created_at\` datetime(3) not null, \`ended_by\` varchar(36) null, \`ended_at\` datetime(3) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`mailbox_grants\` add index \`mailbox_grants_office_id_index\` (\`office_id\`);`);
    this.addSql(`alter table \`mailbox_grants\` add unique \`mailbox_grants_live\` (\`mailbox_id\`, \`office_id\`, \`active_marker\`);`);

    this.addSql(`alter table \`mailboxes\` add constraint \`mailboxes_status\` check (status is not null and status in ('active', 'paused'));`);
    this.addSql(`alter table \`mailboxes\` add constraint \`mailboxes_auth\` check (auth_type is not null and auth_type in ('password'));`);
    this.addSql(`alter table \`mailboxes\` add constraint \`mailboxes_ports\` check (imap_port between 1 and 65535 and smtp_port between 1 and 65535);`);

    this.addSql(`alter table \`mailbox_grants\` add constraint \`mailbox_grants_level\` check (level between 1 and 3);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`mailboxes\`;`);
    this.addSql(`drop table if exists \`mailbox_grants\`;`);
  }

}
