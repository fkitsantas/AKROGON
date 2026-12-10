// Takes the offices migration back out of a database, as a copy that was never updated to it would have it: the new tables and columns out, the old
// key and check back, and its row out of the migrations table. `run(sql)` executes one statement. A real older copy lacks every NEWER migration too.
export async function downgradeOffices(run, postgres) {
  const q = (name) => (postgres ? `"${name}"` : `\`${name}\``)
  await run(`drop table ${q('presence')}`) // newer still
  await run(`delete from mikro_orm_migrations where name like '%\\_presence'`)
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
