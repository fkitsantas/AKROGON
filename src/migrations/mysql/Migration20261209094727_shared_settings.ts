import { Migration } from '@mikro-orm/migrations';

export class Migration20261209094727_shared_settings extends Migration {

  override name = 'Migration20261209094727_shared_settings';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`lodge_settings\` drop column \`currency\`, drop column \`date_format\`, drop column \`language\`, drop column \`timezone\`;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`lodge_settings\` add \`currency\` varchar(3) null, add \`date_format\` varchar(16) null, add \`language\` varchar(8) null, add \`timezone\` varchar(64) null;`);
  }

}
