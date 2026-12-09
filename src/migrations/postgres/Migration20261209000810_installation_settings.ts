import { Migration } from '@mikro-orm/migrations';

export class Migration20261209000810_installation_settings extends Migration {

  override name = 'Migration20261209000810_installation_settings';

  override up(): void | Promise<void> {
    this.addSql(`create table "installation_settings" ("slot" smallint not null, "look" varchar(8) not null, "updated_at" timestamptz(3) not null, primary key ("slot"));`);

    this.addSql(`alter table "installation_settings" add constraint "installation_settings_one_row" check (slot = 1);`);
    this.addSql(`alter table "installation_settings" add constraint "installation_settings_look" check (look in ('full', 'original'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "installation_settings" cascade;`);
  }

}
