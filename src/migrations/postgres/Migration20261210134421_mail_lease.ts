import { Migration } from '@mikro-orm/migrations';

export class Migration20261210134421_mail_lease extends Migration {

  override name = 'Migration20261210134421_mail_lease';

  override up(): void | Promise<void> {
    this.addSql(`alter table "mail_drafts" add "editor_user_id" uuid null, add "editor_office_id" uuid null, add "lease_until" timestamptz(3) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "mail_drafts" drop column "editor_user_id", drop column "editor_office_id", drop column "lease_until";`);
  }

}
