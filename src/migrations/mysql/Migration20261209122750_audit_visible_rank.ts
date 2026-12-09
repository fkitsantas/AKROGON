import { Migration } from '@mikro-orm/migrations';

export class Migration20261209122750_audit_visible_rank extends Migration {

  override name = 'Migration20261209122750_audit_visible_rank';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`audit_entries\` add \`visible_rank\` smallint null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`audit_entries\` drop column \`visible_rank\`;`);
  }

}
