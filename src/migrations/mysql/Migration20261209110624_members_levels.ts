import { Migration } from '@mikro-orm/migrations';

export class Migration20261209110624_members_levels extends Migration {

  override name = 'Migration20261209110624_members_levels';

  override up(): void | Promise<void> {
    this.addSql(`create table \`person_levels\` (\`id\` varchar(36) not null, \`person_id\` varchar(36) not null, \`body\` varchar(8) not null, \`degree_rank\` smallint not null, \`on_date\` varchar(10) null, \`source\` varchar(10) not null, \`set_by_user_id\` varchar(36) not null, \`set_by_name\` varchar(120) not null, \`set_by_office\` varchar(120) null, \`created_at\` datetime(3) not null, \`voided_at\` datetime(3) null, \`voided_by_user_id\` varchar(36) null, \`void_reason\` varchar(16) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`person_levels\` add index \`person_levels_person_id_body_voided_at_index\` (\`person_id\`, \`body\`, \`voided_at\`);`);

    this.addSql(`create table \`person_titles\` (\`id\` varchar(36) not null, \`person_id\` varchar(36) not null, \`body\` varchar(8) not null, \`override\` varchar(24) not null, \`set_by_user_id\` varchar(36) not null, \`set_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`person_titles\` add unique \`person_titles_person_body\` (\`person_id\`, \`body\`);`);

    this.addSql(`alter table \`person_levels\` add constraint \`person_levels_rank\` check (degree_rank is not null and degree_rank between 1 and 4);`);
    this.addSql(`alter table \`person_levels\` add constraint \`person_levels_body\` check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table \`person_levels\` add constraint \`person_levels_source\` check (source is not null and source in ('here', 'elsewhere'));`);
    this.addSql(`alter table \`person_levels\` add constraint \`person_levels_void_state\` check ((voided_at is null and voided_by_user_id is null and void_reason is null) or (voided_at is not null and voided_by_user_id is not null and void_reason is not null));`);

    this.addSql(`alter table \`person_titles\` add constraint \`person_titles_body\` check (body is not null and body in ('lodge', 'chapter'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`person_levels\`;`);
    this.addSql(`drop table if exists \`person_titles\`;`);
  }

}
