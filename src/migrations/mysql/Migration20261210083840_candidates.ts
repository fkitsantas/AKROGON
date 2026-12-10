import { Migration } from '@mikro-orm/migrations';

export class Migration20261210083840_candidates extends Migration {

  override name = 'Migration20261210083840_candidates';

  override up(): void | Promise<void> {
    this.addSql(`create table \`candidates\` (\`id\` varchar(36) not null, \`body\` varchar(8) not null, \`first_name\` varchar(100) null, \`last_name\` varchar(100) null, \`email\` varchar(254) null, \`proposer_id\` varchar(36) null, \`seconder_id\` varchar(36) null, \`meeting_id\` varchar(36) null, \`outcome\` varchar(12) not null default 'pending', \`decided_on\` varchar(10) null, \`person_id\` varchar(36) null, \`created_at\` datetime(3) not null, \`created_by\` varchar(36) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`candidates\` add index \`candidates_body_outcome_index\` (\`body\`, \`outcome\`);`);

    this.addSql(`alter table \`candidates\` add constraint \`candidates_body\` check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table \`candidates\` add constraint \`candidates_outcome\` check (outcome is not null and outcome in ('pending', 'elected', 'not_elected', 'withdrawn'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`candidates\`;`);
  }

}
