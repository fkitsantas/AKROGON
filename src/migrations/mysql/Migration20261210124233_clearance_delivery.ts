import { Migration } from '@mikro-orm/migrations';

export class Migration20261210124233_clearance_delivery extends Migration {

  override name = 'Migration20261210124233_clearance_delivery';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`clearance_requests\` add \`delivered_how\` varchar(10) null, add \`delivered_on\` varchar(10) null, add \`post_reference\` varchar(60) null, add \`delivered_at\` datetime(3) null, add \`delivered_by_user_id\` varchar(36) null, add \`delivered_by_office\` varchar(120) null;`);
    this.addSql(`alter table \`clearance_requests\` add constraint \`clearance_requests_delivered_how\` check (delivered_how is null or delivered_how in ('handed', 'posted'));`);
    this.addSql(`alter table \`clearance_requests\` add constraint \`clearance_requests_post_reference\` check (post_reference is null or delivered_how = 'posted');`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`clearance_requests\` drop constraint \`clearance_requests_delivered_how\`;`);
    this.addSql(`alter table \`clearance_requests\` drop constraint \`clearance_requests_post_reference\`;`);
    this.addSql(`alter table \`clearance_requests\` drop column \`delivered_how\`, drop column \`delivered_on\`, drop column \`post_reference\`, drop column \`delivered_at\`, drop column \`delivered_by_user_id\`, drop column \`delivered_by_office\`;`);
  }

}
