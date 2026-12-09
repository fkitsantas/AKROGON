import { Migration } from '@mikro-orm/migrations';

export class Migration20261209110625_members_linked extends Migration {

  override name = 'Migration20261209110625_members_linked';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`memberships\` add \`linked_at\` datetime(3) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`memberships\` drop column \`linked_at\`;`);
  }

}
