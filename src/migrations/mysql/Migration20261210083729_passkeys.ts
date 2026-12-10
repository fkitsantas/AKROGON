import { Migration } from '@mikro-orm/migrations';

export class Migration20261210083729_passkeys extends Migration {

  override name = 'Migration20261210083729_passkeys';

  override up(): void | Promise<void> {
    this.addSql(`create table \`passkeys\` (\`id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`credential_id\` varchar(255) not null, \`public_key\` text not null, \`alg\` smallint not null, \`sign_count\` bigint not null, \`backup_eligible\` tinyint(1) not null, \`name\` varchar(60) not null, \`created_at\` datetime(3) not null, \`last_used_at\` datetime(3) null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`passkeys\` add unique \`passkeys_credential_id_unique\` (\`credential_id\`);`);
    this.addSql(`alter table \`passkeys\` add index \`passkeys_user_id_index\` (\`user_id\`);`);

    this.addSql(`create table \`passkey_challenges\` (\`id\` varchar(36) not null, \`purpose\` varchar(16) not null, \`user_id\` varchar(36) null, \`browser_hash\` varchar(64) null, \`challenge_hash\` varchar(64) not null, \`expires_at\` datetime(3) not null, \`consumed_at\` datetime(3) null, \`created_at\` datetime(3) not null, primary key (\`id\`)) default character set utf8mb4 collate utf8mb4_bin engine = InnoDB;`);
    this.addSql(`alter table \`passkey_challenges\` add unique \`passkey_challenges_challenge_hash_unique\` (\`challenge_hash\`);`);
    this.addSql(`alter table \`passkey_challenges\` add index \`passkey_challenges_created_at_index\` (\`created_at\`);`);

    this.addSql(`alter table \`sessions\` add \`method\` varchar(16) not null default 'code';`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists \`passkeys\`;`);
    this.addSql(`drop table if exists \`passkey_challenges\`;`);

    this.addSql(`alter table \`sessions\` drop column \`method\`;`);
  }

}
