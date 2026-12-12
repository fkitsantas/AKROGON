// Takes the offices migration back out of a database, as a copy that was never updated to it would have it: the new tables and columns out, the old
// key and check back, and its row out of the migrations table. `run(sql)` executes one statement. A real older copy lacks every NEWER migration too.
export async function downgradeOffices(run, postgres) {
  const q = (name) => (postgres ? `"${name}"` : `\`${name}\``)
  await downgradePresence(run)
  await downgradeBodies(run, postgres)
  await run(`drop table ${q('installation_settings')}`) // the look's table is newer than all of these: a copy without the offices has not got it either
  await run(`delete from mikro_orm_migrations where name like '%\\_installation_settings'`)
  for (const table of ['office_permissions', 'office_transfers', 'transfer_groups', 'transfer_approvals', 'handover_items', 'office_tasks', 'notices', 'invitations']) await run(`drop table ${q(table)}`)
  await run('alter table audit_entries drop column subject_office_id')
  await run('alter table office_assignments drop constraint office_assignments_marker_state')
  await run('alter table office_assignments drop constraint office_assignments_capacity_seat')
  await run(postgres ? 'alter table office_assignments drop constraint office_assignments_seat_active' : 'alter table office_assignments drop index office_assignments_seat_active')
  await run(postgres ? 'drop index office_assignments_transfer_id_index' : 'alter table office_assignments drop index office_assignments_transfer_id_index')
  await run('alter table office_assignments drop column capacity, drop column seat, drop column transfer_id')
  await run(postgres ? 'alter table office_assignments add constraint office_assignments_office_id_active_marker_unique unique (office_id, active_marker)' : 'alter table office_assignments add unique office_assignments_office_id_active_marker_unique (office_id, active_marker)')
  await run('alter table office_assignments add constraint office_assignments_active_marker check ((ended_at is null and active_marker = 1) or (ended_at is not null and active_marker is null))')
  await run('alter table offices drop constraint offices_seats')
  await run('alter table offices drop column description, drop column responsibilities, drop column seats, drop column sort_order, drop column archived_at')
  await run(`delete from mikro_orm_migrations where name like '%\\_offices'`)
}
// The sign-in migration out as well (its tables, and its row). Call downgradeOffices first.
export async function downgradeSignIn(run, postgres) {
  const q = (name) => (postgres ? `"${name}"` : `\`${name}\``)
  for (const table of ['users', 'sign_in_challenges', 'sessions', 'sign_in_gate', 'offices', 'office_assignments']) await run(`drop table ${q(table)}${postgres ? ' cascade' : ''}`)
  await run(`delete from mikro_orm_migrations where name like '%\\_sign_in'`)
}
// The shared settings migration out (older than the members ones): the four columns it dropped from lodge_settings come back, empty, and its row goes.
export async function downgradeSharedSettings(run) {
  await run('alter table lodge_settings add currency varchar(3) null, add date_format varchar(16) null, add language varchar(8) null, add timezone varchar(64) null')
  await run(`delete from mikro_orm_migrations where name like '%\\_shared_settings'`)
}
// The four members migrations out (the newest but presence): their tables and their rows.
export async function downgradeMembers(run, postgres) {
  for (const table of ['person_titles', 'person_levels', 'membership_statuses', 'memberships', 'people']) await run(`drop table ${postgres ? `"${table}" cascade` : `\`${table}\``}`)
  await run(`delete from mikro_orm_migrations where name like '%\\_members\\_%'`)
}
// The files migration out (older than the shared settings and the members ones): its two tables and its row.
export async function downgradeFiles(run, postgres) {
  for (const table of ['files']) await run(`drop table ${postgres ? `"${table}" cascade` : `\`${table}\``}`)
  await run(`delete from mikro_orm_migrations where name like '%\\_files'`)
}
// The meetings migration out (newer than the members ones): its three tables, and its row. downgradeBodies calls it after the elect one.
export async function downgradeMeetings(run, postgres) {
  for (const table of ['meetings', 'meeting_items', 'meeting_work_types']) await run(`drop table ${postgres ? `"${table}"` : `\`${table}\``}`)
  await run(`delete from mikro_orm_migrations where name like '%\\_meetings'`)
}
// The bodies migration out, after the elect, meetings, members, shared settings and files ones (they are all newer): its columns, keys and checks, and its row. The shared settings table is dropped by downgradeOffices, so it is not repaired here.
export async function downgradeBodies(run, postgres) {
  await downgradeElect(run, postgres) // the newest of these: its head key needs the role and body columns that this takes out, and its plans refer to a meeting
  await downgradeMeetings(run, postgres)
  await downgradeMembers(run, postgres)
  await downgradeSharedSettings(run)
  await downgradeFiles(run, postgres)
  await run('alter table installation_settings drop constraint installation_settings_join')
  await run('alter table installation_settings drop column version, drop column shared_name, drop column join_style, drop column timezone, drop column currency, drop column date_format, drop column language')
  await run('alter table audit_entries drop column body')
  await run('delete from lodge_settings where slot <> 1')
  await run('alter table lodge_settings drop constraint lodge_settings_slots')
  await run('alter table lodge_settings drop column closed_at')
  for (const column of ['currency', 'timezone', 'date_format', 'language']) await run(postgres ? `alter table lodge_settings alter column ${column} set not null` : `alter table lodge_settings modify ${column} ${{ currency: 'varchar(3)', timezone: 'varchar(64)', date_format: 'varchar(16)', language: 'varchar(8)' }[column]} not null`)
  await run('alter table lodge_settings add constraint lodge_settings_one_row check (slot = 1)')
  await run(postgres ? 'alter table offices drop constraint offices_body_name_unique' : 'alter table offices drop index offices_body_name_unique')
  await run('alter table offices drop constraint offices_body')
  await run('alter table offices drop column body, drop column role')
  await run(postgres ? 'alter table offices add constraint offices_name_unique unique (name)' : 'alter table offices add unique offices_name_unique (name)')
  await run('alter table transfer_groups drop column body')
  await run(`delete from mikro_orm_migrations where name like '%\\_bodies'`)
}
// The presence migration (the newest of all) out, then every migration newer than the bodies one in turn: their columns, tables and rows. Call it before downgradeBodies.
export async function downgradePresence(run) {
  await run('drop table mailbox_client_grants') // the mail client migration is the newest of all, out before presence
  await run(`delete from mikro_orm_migrations where name like '%\\_mail\\_client\\_grants'`)
  await run('drop table presence')
  await run(`delete from mikro_orm_migrations where name like '%\\_presence'`)
  await run(`delete from mikro_orm_migrations where name like '%\\_mail\\_lease'`) // the newest of all; its columns go with mail_drafts below
  await run(`delete from mikro_orm_migrations where name like '%\\_mail\\_delete'`) // its columns go with mailbox_messages below
  await run('drop table mail_attachments')
  await run(`delete from mikro_orm_migrations where name like '%\\_mail\\_attachments'`)
  await run('drop table mail_draft_revisions')
  await run(`delete from mikro_orm_migrations where name like '%\\_mail\\_revisions'`)
  await run(`delete from mikro_orm_migrations where name like '%\\_mail\\_safeguards'`) // its columns go with the tables below
  for (const table of ['mail_outbox', 'mail_drafts']) await run(`drop table ${table}`) // the drafts migration is the one before it (its column of mailbox_messages goes with that table below)
  await run(`delete from mikro_orm_migrations where name like '%\\_mail\\_drafts'`)
  await run(`delete from mikro_orm_migrations where name like '%\\_lodge_year\\_return'`) // its column goes with the table
  for (const table of ['lodge_year_reminders', 'lodge_year_dates']) await run(`drop table ${table}`) // the lodge-year migration is before it
  await run(`delete from mikro_orm_migrations where name like '%\\_lodge_year'`)
  for (const table of ['mailbox_messages', 'mailbox_threads', 'mailbox_folders']) await run(`drop table ${table}`) // the mail migration is the one before it
  await run(`delete from mikro_orm_migrations where name like '%\\_mailbox_mail'`)
  await run(`delete from mikro_orm_migrations where name like '%\\_clearance\\_delivery'`) // its columns go with the table
  await run('drop table clearance_requests') // the clearance migration is next
  await run(`delete from mikro_orm_migrations where name like '%\\_clearance'`)
  for (const table of ['mailbox_grants', 'mailboxes']) await run(`drop table ${table}`) // the mailboxes migration is the one before it
  await run(`delete from mikro_orm_migrations where name like '%\\_mailboxes'`)
  for (const table of ['meeting_attendance', 'meeting_recipients', 'meeting_replies', 'meeting_summons']) await run(`drop table ${table}`) // the summons migration is out next
  await run(`delete from mikro_orm_migrations where name like '%\\_summons'`)
  await run('alter table people drop column phone, drop column address')
  await run('alter table installation_settings drop column contacts_lodge, drop column contacts_chapter')
  await run(`delete from mikro_orm_migrations where name like '%\\_contacts'`)
  await run('drop table candidates') // the candidates migration is out next
  await run(`delete from mikro_orm_migrations where name like '%\\_candidates'`)
  for (const table of ['passkey_challenges', 'passkeys']) await run(`drop table ${table}`) // the passkeys migration is the newest of all: out first
  await run('alter table sessions drop column method')
  await run(`delete from mikro_orm_migrations where name like '%\\_passkeys'`)
  for (const table of ['minutes_versions', 'minutes']) await run(`drop table ${table}`) // the minutes migration is the newest of all: out first
  await run(`delete from mikro_orm_migrations where name like '%\\_minutes'`)
  await run('alter table memberships drop column erased_at') // the memberships_erased_at migration is the newest of all
  await run(`delete from mikro_orm_migrations where name like '%\\_memberships\\_erased\\_at'`)
  for (const table of ['file_upload_parts', 'file_uploads']) await run(`drop table ${table}`) // the files_uploads migration is the newest of all: out first
  await run('alter table installation_settings drop column files_quota_bytes')
  await run(`delete from mikro_orm_migrations where name like '%\\_files\\_uploads'`)
  await run('alter table audit_entries drop column visible_rank') // the audit_visible_rank migration is newer still: out first
  await run(`delete from mikro_orm_migrations where name like '%\\_audit\\_visible\\_rank'`)
}
// The Master Elect's migration out (older than presence, newer than the meetings): its tables, the head key of offices, the route and the old check of transfers, and its row. Every other
// take-out calls it first through downgradeBodies.
export async function downgradeElect(run, postgres) {
  const q = (name) => (postgres ? `"${name}"` : `\`${name}\``)
  for (const table of ['installation_plans', 'installation_chairs', 'installation_items', 'installation_mails']) await run(`drop table ${q(table)}`)
  await run(postgres ? 'alter table offices drop constraint offices_head_unique' : 'alter table offices drop index offices_head_unique')
  await run('alter table offices drop constraint offices_head_marker')
  await run('alter table offices drop column head_marker')
  await run("alter table office_transfers add constraint office_transfers_open_marker check ((status in ('draft', 'awaiting_approval', 'invited', 'accepted', 'expired') and open_marker is not null and open_marker = 1) or (status in ('completed', 'rejected', 'declined', 'cancelled') and open_marker is null))")
  await run('alter table office_transfers drop constraint office_transfers_open_status')
  await run('alter table office_transfers drop constraint office_transfers_route')
  await run('alter table office_transfers drop column route')
  await run(`delete from mikro_orm_migrations where name like '%\\_elect_tables'`)
}
