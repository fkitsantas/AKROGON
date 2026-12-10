import { Migration } from '@mikro-orm/migrations';

export class Migration20261210084127_contacts extends Migration {

  override name = 'Migration20261210084127_contacts';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`installation_settings\` add \`contacts_lodge\` tinyint(1) not null default false, add \`contacts_chapter\` tinyint(1) not null default false;`);

    this.addSql(`alter table \`people\` add \`phone\` varchar(40) null, add \`address\` varchar(400) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`installation_settings\` drop column \`contacts_lodge\`, drop column \`contacts_chapter\`;`);

    this.addSql(`alter table \`people\` drop column \`phone\`, drop column \`address\`;`);
  }

}
