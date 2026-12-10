import { Migration } from '@mikro-orm/migrations';

export class Migration20261210123028_clearance extends Migration {

  override name = 'Migration20261210123028_clearance';

  override up(): void | Promise<void> {
    this.addSql(`create table \`clearance_requests\` (\`id\` varchar(36) not null, \`body\` varchar(8) not null, \`person_id\` varchar(36) not null, \`requested_on\` varchar(10) not null, \`channel\` varchar(10) not null, \`status\` varchar(10) not null default 'open', \`open_marker\` smallint null, \`indebted\` tinyint(1) null, \`clear_to\` varchar(10) null, \`discharged_on\` varchar(10) null, \`stated_at\` datetime(3) null, \`stated_by_user_id\` varchar(36) null, \`stated_by_office\` varchar(120) null, \`issued_at\` datetime(3) null, \`issued_by_user_id\` varchar(36) null, \`issued_by_office\` varchar(120) null, \`file_id\` varchar(36) null, \`template_version\` smallint null, \`created_by\` varchar(36) not null, \`created_at\` datetime(3) not null, \`updated_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`clearance_requests\` add index \`clearance_requests_body_status_index\` (\`body\`, \`status\`);`);
    this.addSql(`alter table \`clearance_requests\` add unique \`clearance_requests_open\` (\`person_id\`, \`body\`, \`open_marker\`);`);

    this.addSql(`alter table \`clearance_requests\` add constraint \`clearance_requests_body\` check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table \`clearance_requests\` add constraint \`clearance_requests_status\` check (status is not null and status in ('open', 'withdrawn', 'issued'));`);
    this.addSql(`alter table \`clearance_requests\` add constraint \`clearance_requests_channel\` check (channel is not null and channel in ('in_person', 'letter', 'email'));`);
    this.addSql(`alter table \`clearance_requests\` add constraint \`clearance_requests_marker_state\` check ((status = 'open' and open_marker is not null and open_marker = 1) or (status <> 'open' and open_marker is null));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`clearance_requests\`;`);
  }

}
