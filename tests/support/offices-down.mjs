// Takes the offices migration back out of a database, as a copy that was never updated to it would have it: the new tables and columns out, the old
// key and check back, and its row out of the migrations table. `run(sql)` executes one statement. A real older copy lacks every NEWER migration too.
export async function downgradeOffices(run, postgres) {
  const q = (name) => (postgres ? `"${name}"` : `\`${name}\``)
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
// The meetings migration out (the newest): its three tables, and its row. downgradeBodies calls it first, so every older downgrade starts from a copy without it.
export async function downgradeMeetings(run, postgres) {
  for (const table of ['meetings', 'meeting_items', 'meeting_work_types']) await run(`drop table ${postgres ? `"${table}"` : `\`${table}\``}`)
  await run(`delete from mikro_orm_migrations where name like '%\\_meetings'`)
}
// The bodies migration out: its columns, keys and checks, and its row. The shared settings table is dropped by downgradeOffices, so it is not repaired here.
export async function downgradeBodies(run, postgres) {
  await downgradeElect(run, postgres) // newer than the meetings, which refer to nothing of it, but its plans refer to a meeting
  await downgradeMeetings(run, postgres)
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
// The Master Elect's migration out (the newest): its tables, the head key of offices, the route and the old check of transfers, and its row. Every other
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
