import { Migration } from '@mikro-orm/migrations';

export class Migration20261210130740_mail_safeguards extends Migration {

  override name = 'Migration20261210130740_mail_safeguards';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`mail_drafts\` add \`base_seq\` bigint null;`);

    this.addSql(`alter table \`mail_outbox\` add \`ack_seq\` bigint null, add \`copied_at\` datetime(3) null, add \`copy_error\` varchar(32) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`mail_drafts\` drop column \`base_seq\`;`);

    this.addSql(`alter table \`mail_outbox\` drop column \`ack_seq\`, drop column \`copied_at\`, drop column \`copy_error\`;`);
  }

}
