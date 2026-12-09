import { Migration } from '@mikro-orm/migrations';

export class Migration20261209112946_meetings extends Migration {

  override name = 'Migration20261209112946_meetings';

  override up(): void | Promise<void> {
    this.addSql(`create table \`meetings\` (\`id\` varchar(36) not null, \`body\` varchar(8) not null, \`kind\` varchar(16) not null default 'regular', \`status\` varchar(12) not null default 'planned', \`title\` varchar(150) null, \`starts_at\` datetime(3) not null, \`ends_at\` datetime(3) not null, \`zone\` varchar(64) not null, \`place\` varchar(200) null, \`notes\` text null, \`dispensation_note\` varchar(300) null, \`created_by\` varchar(36) not null, \`created_by_office\` varchar(36) null, \`created_at\` datetime(3) not null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`meetings\` add index \`meetings_body_starts_at_index\` (\`body\`, \`starts_at\`);`);
    this.addSql(`alter table \`meetings\` add index \`meetings_status_index\` (\`status\`);`);
    this.addSql(`alter table \`meetings\` add unique \`meetings_slot\` (\`body\`, \`starts_at\`, \`kind\`);`);

    this.addSql(`create table \`meeting_items\` (\`id\` varchar(36) not null, \`meeting_id\` varchar(36) not null, \`position\` int not null, \`type_id\` varchar(36) null, \`title\` varchar(150) not null, \`detail\` text null, \`office_id\` varchar(36) null, \`created_at\` datetime(3) not null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`meeting_items\` add index \`meeting_items_meeting_id_position_index\` (\`meeting_id\`, \`position\`);`);

    this.addSql(`create table \`meeting_work_types\` (\`id\` varchar(36) not null, \`body\` varchar(8) not null, \`name\` varchar(150) not null, \`sort_order\` int not null default 0, \`archived_at\` datetime(3) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`meeting_work_types\` add unique \`meeting_work_types_body_name\` (\`body\`, \`name\`);`);

    this.addSql(`alter table \`meetings\` add constraint \`meetings_body\` check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table \`meetings\` add constraint \`meetings_kind\` check (kind is not null and kind in ('regular', 'installation', 'emergency', 'rehearsal', 'other'));`);
    this.addSql(`alter table \`meetings\` add constraint \`meetings_status\` check (status is not null and status in ('planned', 'held', 'cancelled'));`);
    this.addSql(`alter table \`meetings\` add constraint \`meetings_times\` check (ends_at > starts_at);`);

    this.addSql(`alter table \`meeting_work_types\` add constraint \`meeting_work_types_body\` check (body is not null and body in ('lodge', 'chapter'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`meetings\`;`);
    this.addSql(`drop table if exists \`meeting_items\`;`);
    this.addSql(`drop table if exists \`meeting_work_types\`;`);
  }

}
