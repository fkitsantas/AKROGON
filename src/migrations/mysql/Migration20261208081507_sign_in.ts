import { Migration } from '@mikro-orm/migrations';

export class Migration20261208081507_sign_in extends Migration {

  override name = 'Migration20261208081507_sign_in';

  override up(): void | Promise<void> {
    this.addSql(`create table \`offices\` (\`id\` varchar(36) not null, \`name\` varchar(120) not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`offices\` add unique \`offices_name_unique\` (\`name\`);`);

    this.addSql(`create table \`office_assignments\` (\`id\` varchar(36) not null, \`office_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`started_at\` datetime(3) not null, \`ended_at\` datetime(3) null, \`active_marker\` smallint null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`office_assignments\` add index \`office_assignments_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`office_assignments\` add unique \`office_assignments_office_id_active_marker_unique\` (\`office_id\`, \`active_marker\`);`);

    this.addSql(`create table \`sessions\` (\`id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`token_hash\` varchar(64) not null, \`created_at\` datetime(3) not null, \`last_seen_at\` datetime(3) not null, \`expires_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`sessions\` add unique \`sessions_token_hash_unique\` (\`token_hash\`);`);
    this.addSql(`alter table \`sessions\` add index \`sessions_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`sessions\` add index \`sessions_expires_at_index\` (\`expires_at\`);`);

    this.addSql(`create table \`sign_in_challenges\` (\`id\` varchar(36) not null, \`email\` varchar(254) not null, \`code_hash\` varchar(64) not null, \`browser_hash\` varchar(64) not null, \`attempts_left\` smallint not null, \`counted\` tinyint(1) not null, \`expires_at\` datetime(3) not null, \`consumed_at\` datetime(3) null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`sign_in_challenges\` add index \`sign_in_challenges_browser_hash_index\` (\`browser_hash\`);`);
    this.addSql(`alter table \`sign_in_challenges\` add index \`sign_in_challenges_email_created_at_index\` (\`email\`, \`created_at\`);`);
    this.addSql(`alter table \`sign_in_challenges\` add index \`sign_in_challenges_created_at_index\` (\`created_at\`);`);

    this.addSql(`create table \`sign_in_gate\` (\`slot\` smallint unsigned not null, \`turns\` int not null, primary key (\`slot\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);

    this.addSql(`create table \`users\` (\`id\` varchar(36) not null, \`email\` varchar(254) not null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`users\` add unique \`users_email_unique\` (\`email\`);`);

    this.addSql(`alter table \`office_assignments\` add constraint \`office_assignments_active_marker\` check ((ended_at is null and active_marker = 1) or (ended_at is not null and active_marker is null));`);

    this.addSql(`alter table \`sign_in_gate\` add constraint \`sign_in_gate_one_row\` check (slot = 1);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`offices\`;`);
    this.addSql(`drop table if exists \`office_assignments\`;`);
    this.addSql(`drop table if exists \`sessions\`;`);
    this.addSql(`drop table if exists \`sign_in_challenges\`;`);
    this.addSql(`drop table if exists \`sign_in_gate\`;`);
    this.addSql(`drop table if exists \`users\`;`);
  }

}
