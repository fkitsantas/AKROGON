import { Migration } from '@mikro-orm/migrations';

export class Migration20261210131811_mail_delete extends Migration {

  override name = 'Migration20261210131811_mail_delete';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`mailbox_messages\` add \`deleted_at\` datetime(3) null, add \`delete_state\` varchar(8) null, add \`delete_tries\` smallint not null default 0, add \`delete_error\` varchar(32) null, add \`delete_by\` varchar(36) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`mailbox_messages\` drop column \`deleted_at\`, drop column \`delete_state\`, drop column \`delete_tries\`, drop column \`delete_error\`, drop column \`delete_by\`;`);
  }

}
