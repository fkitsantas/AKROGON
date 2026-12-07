import { Migration } from '@mikro-orm/migrations';

export class Migration20261207152924_add_description extends Migration {

  override name = 'Migration20261207152924_add_description';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`offices\` add \`description\` varchar(500) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`offices\` drop column \`description\`;`);
  }

}
