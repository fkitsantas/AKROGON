import { Migration } from '@mikro-orm/migrations';

export class Migration20261209120021_presence extends Migration {

  override name = 'Migration20261209120021_presence';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`sessions\` add \`contact_at\` datetime(3) null;`);

    this.addSql(`alter table \`users\` add \`appear_offline\` tinyint(1) not null default false;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`sessions\` drop column \`contact_at\`;`);

    this.addSql(`alter table \`users\` drop column \`appear_offline\`;`);
  }

}
