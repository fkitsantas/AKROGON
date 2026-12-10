import { Migration } from '@mikro-orm/migrations';

export class Migration20261210083729_passkeys extends Migration {

  override name = 'Migration20261210083729_passkeys';

  override up(): void | Promise<void> {
    this.addSql(`create table "passkeys" ("id" uuid not null, "user_id" uuid not null, "credential_id" varchar(255) not null, "public_key" text not null, "alg" smallint not null, "sign_count" bigint not null, "backup_eligible" boolean not null, "name" varchar(60) not null, "created_at" timestamptz(3) not null, "last_used_at" timestamptz(3) null, primary key ("id"));`);
    this.addSql(`alter table "passkeys" add constraint "passkeys_credential_id_unique" unique ("credential_id");`);
    this.addSql(`create index "passkeys_user_id_index" on "passkeys" ("user_id");`);

    this.addSql(`create table "passkey_challenges" ("id" uuid not null, "purpose" varchar(16) not null, "user_id" uuid null, "browser_hash" varchar(64) null, "challenge_hash" varchar(64) not null, "expires_at" timestamptz(3) not null, "consumed_at" timestamptz(3) null, "created_at" timestamptz(3) not null, primary key ("id"));`);
    this.addSql(`alter table "passkey_challenges" add constraint "passkey_challenges_challenge_hash_unique" unique ("challenge_hash");`);
    this.addSql(`create index "passkey_challenges_created_at_index" on "passkey_challenges" ("created_at");`);

    this.addSql(`alter table "sessions" add "method" varchar(16) not null default 'code';`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "passkeys" cascade;`);
    this.addSql(`drop table if exists "passkey_challenges" cascade;`);

    this.addSql(`alter table "sessions" drop column "method";`);
  }

}
