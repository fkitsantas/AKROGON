import { Migration } from '@mikro-orm/migrations';

export class Migration20261210124823_lodge_year_return extends Migration {

  override name = 'Migration20261210124823_lodge_year_return';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`lodge_year_dates\` add \`return_months\` smallint not null default 1;`);
    this.addSql(`alter table \`lodge_year_dates\` add constraint \`lodge_year_dates_return_months\` check (return_months is not null and return_months >= 1 and return_months <= 6);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`lodge_year_dates\` drop constraint \`lodge_year_dates_return_months\`;`);
    this.addSql(`alter table \`lodge_year_dates\` drop column \`return_months\`;`);
  }

}
