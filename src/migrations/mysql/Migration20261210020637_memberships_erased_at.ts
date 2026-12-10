import { Migration } from '@mikro-orm/migrations';

export class Migration20261210020637_memberships_erased_at extends Migration {

  override name = 'Migration20261210020637_memberships_erased_at';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`memberships\` add \`erased_at\` datetime(3) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`memberships\` drop column \`erased_at\`;`);
  }

}
