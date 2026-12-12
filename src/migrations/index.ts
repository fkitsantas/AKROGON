// The list of migrations, one per database family (src/migrations/mysql for MariaDB and MySQL, src/migrations/postgres for PostgreSQL), in the order they run.
// The migration files themselves are generated (npm run migration:create) and are not edited by hand, apart from the ordering noted below. src/platform/db.ts
// hands this list to the ORM, and only src/platform/migration.ts applies it (under the lock, after a checked backup).
// Imported statically
// Imported statically so migrations are bundled into the release. Add each new one to both lists, in order.
import { Migration20261207155227_pilot as mysql1 } from './mysql/Migration20261207155227_pilot'
import { Migration20261207155227_pilot as postgres1 } from './postgres/Migration20261207155227_pilot'
import { Migration20261208005610_lodge_settings_audit as mysql2 } from './mysql/Migration20261208005610_lodge_settings_audit'
import { Migration20261208005610_lodge_settings_audit as postgres2 } from './postgres/Migration20261208005610_lodge_settings_audit'
import { Migration20261208011823_jobs as mysql3 } from './mysql/Migration20261208011823_jobs'
import { Migration20261208011823_jobs as postgres3 } from './postgres/Migration20261208011823_jobs'
import { Migration20261208081507_sign_in as mysql4 } from './mysql/Migration20261208081507_sign_in'
import { Migration20261208081507_sign_in as postgres4 } from './postgres/Migration20261208081507_sign_in'
// The offices migration adds columns and the new seat key and checks first, and drops the old key and check last (hand-ordered after generating).
import { Migration20261208131531_offices as mysql5 } from './mysql/Migration20261208131531_offices'
import { Migration20261208131531_offices as postgres5 } from './postgres/Migration20261208131531_offices'
import { Migration20261209000810_installation_settings as mysql6 } from './mysql/Migration20261209000810_installation_settings'
import { Migration20261209000810_installation_settings as postgres6 } from './postgres/Migration20261209000810_installation_settings'
// The bodies migration adds a body to offices, Installations and history, the shared settings, and the chapter's slot: it adds first and drops the old key and check last (hand-ordered after generating).
import { Migration20261209011639_bodies as mysql7 } from './mysql/Migration20261209011639_bodies'
import { Migration20261209011639_bodies as postgres7 } from './postgres/Migration20261209011639_bodies'
// The files migration adds the files table.
import { Migration20261209073210_files as mysql8 } from './mysql/Migration20261209073210_files'
import { Migration20261209073210_files as postgres8 } from './postgres/Migration20261209073210_files'
// The shared settings migration drops the four shared columns of lodge_settings, which installation_settings holds now.
import { Migration20261209094727_shared_settings as mysql9 } from './mysql/Migration20261209094727_shared_settings'
import { Migration20261209094727_shared_settings as postgres9 } from './postgres/Migration20261209094727_shared_settings'
import { Migration20261209110621_members_people as mysql10 } from './mysql/Migration20261209110621_members_people'
import { Migration20261209110621_members_people as postgres10 } from './postgres/Migration20261209110621_members_people'
import { Migration20261209110622_members_memberships as mysql11 } from './mysql/Migration20261209110622_members_memberships'
import { Migration20261209110622_members_memberships as postgres11 } from './postgres/Migration20261209110622_members_memberships'
import { Migration20261209110623_members_statuses as mysql12 } from './mysql/Migration20261209110623_members_statuses'
import { Migration20261209110623_members_statuses as postgres12 } from './postgres/Migration20261209110623_members_statuses'
// The levels migration (degrees and titles) is named a members migration and dated between them and presence, so it is the fourth of them and the chain that takes them out and the lists of tests find it.
import { Migration20261209110624_members_levels as mysql13 } from './mysql/Migration20261209110624_members_levels'
import { Migration20261209110624_members_levels as postgres13 } from './postgres/Migration20261209110624_members_levels'
// The linked migration adds the per-body link (memberships.linked_at); dated before presence so that presence stays the newest of the members and files ones.
import { Migration20261209110625_members_linked as mysql14 } from './mysql/Migration20261209110625_members_linked'
import { Migration20261209110625_members_linked as postgres14 } from './postgres/Migration20261209110625_members_linked'
// The meetings migration adds the calendar's tables.
import { Migration20261209112946_meetings as mysql15 } from './mysql/Migration20261209112946_meetings'
import { Migration20261209112946_meetings as postgres15 } from './postgres/Migration20261209112946_meetings'
// The elect migration adds the Master Elect's tables, the head key of offices and the route and the arranged status of transfers: the old transfer check is dropped last (hand-ordered after generating).
import { Migration20261209113025_elect_tables as mysql16 } from './mysql/Migration20261209113025_elect_tables'
import { Migration20261209113025_elect_tables as postgres16 } from './postgres/Migration20261209113025_elect_tables'
// The audit_visible_rank migration adds the degree that opens an entry about a file (audit_entries.visible_rank).
import { Migration20261209122750_audit_visible_rank as mysql18 } from './mysql/Migration20261209122750_audit_visible_rank'
import { Migration20261209122750_audit_visible_rank as postgres18 } from './postgres/Migration20261209122750_audit_visible_rank'
// The files_uploads migration adds the tables of uploads in parts and the quota setting.
import { Migration20261209134717_files_uploads as mysql19 } from './mysql/Migration20261209134717_files_uploads'
import { Migration20261209134717_files_uploads as postgres19 } from './postgres/Migration20261209134717_files_uploads'
// The memberships_erased_at migration adds the per-body erasure mark (memberships.erased_at).
import { Migration20261210020637_memberships_erased_at as mysql20 } from './mysql/Migration20261210020637_memberships_erased_at'
import { Migration20261210020637_memberships_erased_at as postgres20 } from './postgres/Migration20261210020637_memberships_erased_at'
// The minutes migration adds the minutes of meetings and their versions.
import { Migration20261210083012_minutes as mysql21 } from './mysql/Migration20261210083012_minutes'
import { Migration20261210083012_minutes as postgres21 } from './postgres/Migration20261210083012_minutes'
// The passkeys migration adds the tables of passkeys and their challenges.
import { Migration20261210083729_passkeys as mysql22 } from './mysql/Migration20261210083729_passkeys'
import { Migration20261210083729_passkeys as postgres22 } from './postgres/Migration20261210083729_passkeys'

// The candidates migration adds the table of people proposed for membership.
import { Migration20261210083840_candidates as mysql23 } from './mysql/Migration20261210083840_candidates'
import { Migration20261210083840_candidates as postgres23 } from './postgres/Migration20261210083840_candidates'
// The contacts migration adds the phone and address of a person and the two switches that keep them.
import { Migration20261210084127_contacts as mysql24 } from './mysql/Migration20261210084127_contacts'
import { Migration20261210084127_contacts as postgres24 } from './postgres/Migration20261210084127_contacts'
// The summons migration adds the summons, recipients, replies and attendance tables of a meeting.
import { Migration20261210084311_summons as mysql25 } from './mysql/Migration20261210084311_summons'
import { Migration20261210084311_summons as postgres25 } from './postgres/Migration20261210084311_summons'
// The mailboxes migration adds the connection of an office's mailbox and what other offices may do with it.
import { Migration20261210123345_mailboxes as mysql26 } from './mysql/Migration20261210123345_mailboxes'
import { Migration20261210123345_mailboxes as postgres26 } from './postgres/Migration20261210123345_mailboxes'
// The clearance migration adds the table of requests for clearance certificates.
import { Migration20261210123746_clearance as mysql27 } from './mysql/Migration20261210123746_clearance'
import { Migration20261210123746_clearance as postgres27 } from './postgres/Migration20261210123746_clearance'
// The clearance delivery migration adds how and when an issued certificate was given or posted.
import { Migration20261210124233_clearance_delivery as mysql28 } from './mysql/Migration20261210124233_clearance_delivery'
import { Migration20261210124233_clearance_delivery as postgres28 } from './postgres/Migration20261210124233_clearance_delivery'
// The mail migration adds what sync keeps of a mailbox's mail (folders, threads, messages).
import { Migration20261210124341_mailbox_mail as mysql29 } from './mysql/Migration20261210124341_mailbox_mail'
import { Migration20261210124341_mailbox_mail as postgres29 } from './postgres/Migration20261210124341_mailbox_mail'
// The lodge-year migration adds the by-law dates of a body and the proof of each reminder sent.
import { Migration20261210124459_lodge_year as mysql30 } from './mysql/Migration20261210124459_lodge_year'
import { Migration20261210124459_lodge_year as postgres30 } from './postgres/Migration20261210124459_lodge_year'
// The lodge-year return migration adds the months after the year end that the annual return is due.
import { Migration20261210124823_lodge_year_return as mysql31 } from './mysql/Migration20261210124823_lodge_year_return'
import { Migration20261210124823_lodge_year_return as postgres31 } from './postgres/Migration20261210124823_lodge_year_return'
// The drafts migration adds drafts of outgoing mail and the outbox, and the Message-ID of a stored message.
import { Migration20261210130037_mail_drafts as mysql32 } from './mysql/Migration20261210130037_mail_drafts'
import { Migration20261210130037_mail_drafts as postgres32 } from './postgres/Migration20261210130037_mail_drafts'
// The safeguards migration adds what a draft and its outbox row need to hold a mail back for a newer message, and the copy in the Sent folder.
import { Migration20261210130740_mail_safeguards as mysql33 } from './mysql/Migration20261210130740_mail_safeguards'
import { Migration20261210130740_mail_safeguards as postgres33 } from './postgres/Migration20261210130740_mail_safeguards'
// The revisions migration adds the copies of a draft kept when it matters, and which fetched messages are automatic.
import { Migration20261210131122_mail_revisions as mysql34 } from './mysql/Migration20261210131122_mail_revisions'
import { Migration20261210131122_mail_revisions as postgres34 } from './postgres/Migration20261210131122_mail_revisions'
// The attachments migration adds the table of files attached to drafts (the bytes are in the file store).
import { Migration20261210131632_mail_attachments as mysql35 } from './mysql/Migration20261210131632_mail_attachments'
import { Migration20261210131632_mail_attachments as postgres35 } from './postgres/Migration20261210131632_mail_attachments'
// The delete migration adds the columns that record a message deleted in Akrogon and its removal from the mail server.
import { Migration20261210131811_mail_delete as mysql36 } from './mysql/Migration20261210131811_mail_delete'
import { Migration20261210131811_mail_delete as postgres36 } from './postgres/Migration20261210131811_mail_delete'
// The lease migration adds the editing lease of a draft (one editor at a time); the newest.
import { Migration20261210134421_mail_lease as mysql37 } from './mysql/Migration20261210134421_mail_lease'
import { Migration20261210134421_mail_lease as postgres37 } from './postgres/Migration20261210134421_mail_lease'

// The presence migration adds who is online (last contact and the choice to appear offline).
import { Migration20261210163739_presence as mysql38 } from './mysql/Migration20261210163739_presence'
import { Migration20261210163739_presence as postgres38 } from './postgres/Migration20261210163739_presence'

// The mail client migration adds the Administrator's leave for one person to use a mailbox in their own mail client (#192).
import { Migration20261212005207_mail_client_grants as mysql39 } from './mysql/Migration20261212005207_mail_client_grants'
import { Migration20261212005207_mail_client_grants as postgres39 } from './postgres/Migration20261212005207_mail_client_grants'

export const migrations = { mysql: [mysql1, mysql2, mysql3, mysql4, mysql5, mysql6, mysql7, mysql8, mysql9, mysql10, mysql11, mysql12, mysql13, mysql14, mysql15, mysql16, mysql18, mysql19, mysql20, mysql21, mysql22, mysql23, mysql24, mysql25, mysql26, mysql27, mysql28, mysql29, mysql30, mysql31, mysql32, mysql33, mysql34, mysql35, mysql36, mysql37, mysql38, mysql39], postgres: [postgres1, postgres2, postgres3, postgres4, postgres5, postgres6, postgres7, postgres8, postgres9, postgres10, postgres11, postgres12, postgres13, postgres14, postgres15, postgres16, postgres18, postgres19, postgres20, postgres21, postgres22, postgres23, postgres24, postgres25, postgres26, postgres27, postgres28, postgres29, postgres30, postgres31, postgres32, postgres33, postgres34, postgres35, postgres36, postgres37, postgres38, postgres39] }
