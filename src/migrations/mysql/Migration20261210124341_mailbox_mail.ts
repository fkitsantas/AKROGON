import { Migration } from '@mikro-orm/migrations';

export class Migration20261210124341_mailbox_mail extends Migration {

  override name = 'Migration20261210124341_mailbox_mail';

  override up(): void | Promise<void> {
    this.addSql(`create table \`mailbox_folders\` (\`id\` varchar(36) not null, \`mailbox_id\` varchar(36) not null, \`path\` varchar(255) not null, \`uid_validity\` bigint null, \`last_uid\` bigint not null default '0', \`synced_at\` datetime(3) null, \`failures\` int not null default 0, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`mailbox_folders\` add unique \`mailbox_folders_path\` (\`mailbox_id\`, \`path\`);`);

    this.addSql(`create table \`mailbox_messages\` (\`id\` varchar(36) not null, \`mailbox_id\` varchar(36) not null, \`folder_id\` varchar(36) not null, \`thread_id\` varchar(36) not null, \`uid\` bigint null, \`seq\` bigint not null, \`message_id_hash\` varchar(64) not null, \`in_reply_to_hash\` varchar(64) null, \`subject\` varchar(255) not null, \`from_address\` varchar(254) not null, \`from_name\` varchar(255) not null, \`to_addresses\` text not null, \`sent_at\` datetime(3) not null, \`seen\` tinyint(1) not null, \`flagged\` tinyint(1) not null, \`size\` int not null, \`has_attachments\` tinyint(1) not null, \`preview\` text null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`mailbox_messages\` add index \`mailbox_messages_mailbox_id_message_id_hash_index\` (\`mailbox_id\`, \`message_id_hash\`);`);
    this.addSql(`alter table \`mailbox_messages\` add index \`mailbox_messages_thread_id_sent_at_index\` (\`thread_id\`, \`sent_at\`);`);
    this.addSql(`alter table \`mailbox_messages\` add index \`mailbox_messages_mailbox_id_sent_at_index\` (\`mailbox_id\`, \`sent_at\`);`);
    this.addSql(`alter table \`mailbox_messages\` add unique \`mailbox_messages_uid\` (\`folder_id\`, \`uid\`);`);
    this.addSql(`alter table \`mailbox_messages\` add unique \`mailbox_messages_seq\` (\`mailbox_id\`, \`seq\`);`);

    this.addSql(`create table \`mailbox_threads\` (\`id\` varchar(36) not null, \`mailbox_id\` varchar(36) not null, \`subject\` varchar(255) not null, \`last_message_at\` datetime(3) not null, \`message_count\` int not null default 0, \`visibility\` varchar(7) not null default 'shared', \`status\` varchar(7) not null default 'open', primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`mailbox_threads\` add index \`mailbox_threads_mailbox_id_last_message_at_id_index\` (\`mailbox_id\`, \`last_message_at\`, \`id\`);`);

    this.addSql(`alter table \`mailbox_threads\` add constraint \`mailbox_threads_visibility\` check (visibility is not null and visibility in ('shared', 'private'));`);
    this.addSql(`alter table \`mailbox_threads\` add constraint \`mailbox_threads_status\` check (status is not null and status in ('open', 'waiting', 'done'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`mailbox_folders\`;`);
    this.addSql(`drop table if exists \`mailbox_messages\`;`);
    this.addSql(`drop table if exists \`mailbox_threads\`;`);
  }

}
