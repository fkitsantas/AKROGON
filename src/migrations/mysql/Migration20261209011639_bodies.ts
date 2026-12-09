import { Migration } from '@mikro-orm/migrations';

export class Migration20261209011639_bodies extends Migration {

  override name = 'Migration20261209011639_bodies';

  // Each change only adds, and the old key and the old check are dropped after the ones that replace them: MariaDB and MySQL do not undo a failed migration,
  // so a stop leaves the old rules in force. No row is inserted or changed: every new column has a default or is empty.
  override up(): void | Promise<void> {
    this.addSql(`alter table \`audit_entries\` add \`body\` varchar(8) null;`);

    this.addSql(`alter table \`installation_settings\` add \`version\` int not null default 0, add \`shared_name\` varchar(120) null, add \`join_style\` varchar(8) not null default 'soft', add \`timezone\` varchar(64) null, add \`currency\` varchar(3) null, add \`date_format\` varchar(16) null, add \`language\` varchar(8) null;`);
    this.addSql(`alter table \`installation_settings\` add constraint \`installation_settings_join\` check (join_style is not null and join_style in ('soft', 'line'));`);

    this.addSql(`alter table \`lodge_settings\` add \`closed_at\` datetime(3) null;`);
    this.addSql(`alter table \`lodge_settings\` modify \`currency\` varchar(3) null;`);
    this.addSql(`alter table \`lodge_settings\` modify \`date_format\` varchar(16) null;`);
    this.addSql(`alter table \`lodge_settings\` modify \`language\` varchar(8) null;`);
    this.addSql(`alter table \`lodge_settings\` modify \`timezone\` varchar(64) null;`);
    this.addSql(`alter table \`lodge_settings\` add constraint \`lodge_settings_slots\` check (slot is not null and slot in (1, 2));`);
    this.addSql(`alter table \`lodge_settings\` drop constraint \`lodge_settings_one_row\`;`);

    this.addSql(`alter table \`offices\` add \`body\` varchar(8) not null default 'lodge', add \`role\` varchar(32) null;`);
    this.addSql(`alter table \`offices\` add unique \`offices_body_name_unique\` (\`body\`, \`name\`);`);
    this.addSql(`alter table \`offices\` add constraint \`offices_body\` check (body is not null and body in ('lodge', 'chapter'));`);
    this.addSql(`alter table \`offices\` drop index \`offices_name_unique\`;`);

    this.addSql(`alter table \`transfer_groups\` add \`body\` varchar(8) not null default 'lodge';`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table \`audit_entries\` drop column \`body\`;`);

    this.addSql(`alter table \`installation_settings\` drop constraint \`installation_settings_join\`;`);
    this.addSql(`alter table \`installation_settings\` drop column \`version\`, drop column \`shared_name\`, drop column \`join_style\`, drop column \`timezone\`, drop column \`currency\`, drop column \`date_format\`, drop column \`language\`;`);

    this.addSql(`alter table \`lodge_settings\` drop constraint \`lodge_settings_slots\`;`);
    this.addSql(`alter table \`lodge_settings\` drop column \`closed_at\`;`);
    this.addSql(`alter table \`lodge_settings\` modify \`currency\` varchar(3) not null;`);
    this.addSql(`alter table \`lodge_settings\` modify \`timezone\` varchar(64) not null;`);
    this.addSql(`alter table \`lodge_settings\` modify \`date_format\` varchar(16) not null;`);
    this.addSql(`alter table \`lodge_settings\` modify \`language\` varchar(8) not null;`);
    this.addSql(`alter table \`lodge_settings\` add constraint \`lodge_settings_one_row\` check (slot = 1);`);

    this.addSql(`alter table \`offices\` drop index \`offices_body_name_unique\`;`);
    this.addSql(`alter table \`offices\` drop constraint \`offices_body\`;`);
    this.addSql(`alter table \`offices\` drop column \`body\`, drop column \`role\`;`);
    this.addSql(`alter table \`offices\` add unique \`offices_name_unique\` (\`name\`);`);

    this.addSql(`alter table \`transfer_groups\` drop column \`body\`;`);
  }

}
