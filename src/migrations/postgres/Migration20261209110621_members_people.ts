import { Migration } from '@mikro-orm/migrations';

export class Migration20261209110621_members_people extends Migration {

  override name = 'Migration20261209110621_members_people';

  override up(): void | Promise<void> {
    this.addSql(`create table "people" ("id" uuid not null, "first_name" varchar(100) not null, "last_name" varchar(100) not null, "known_as" varchar(100) null, "email" varchar(254) null, "user_id" uuid null, "created_at" timestamptz(3) not null, "deleted_at" timestamptz(3) null, "anonymised_at" timestamptz(3) null, primary key ("id"));`);
    this.addSql(`alter table "people" add constraint "people_user_id_unique" unique ("user_id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "people" cascade;`);
  }

}
