// The one list of entities and ORM settings, used by the running app (db.ts), the setup wizard's database probe and the migration generator.
// Adding an entity means adding it here, generating migrations for both database families, and checking the backup covers its table.
import { types } from '@mikro-orm/core'
import { Migrator } from '@mikro-orm/migrations'
// oxlint-disable-next-line no-restricted-imports -- pilot only: the ORM must register the pilot entity; Phase 1 should pass entities in from outside
import { PilotEvent } from '../modules/pilot/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { AuditEntry } from '../modules/audit/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { LodgeSettings } from '../modules/lodge/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { InstallationSettings } from '../modules/lodge/installation.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { User, SignInChallenge, Session, SignInGate, Presence, Passkey, PasskeyChallenge } from '../modules/auth/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { Meeting, MeetingItem, MeetingWorkType, MeetingSummons, MeetingRecipient, MeetingReply, MeetingAttendance } from '../modules/meetings/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { LodgeYearDate, LodgeYearReminder } from '../modules/lodgeyear/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { ClearanceRequest } from '../modules/clearance/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { Minutes, MinutesVersion } from '../modules/minutes/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- the ORM registers every module's entities
import { Mailbox, MailboxClientGrant, MailboxFolder, MailboxGrant, MailboxMessage, MailboxThread, MailAttachment, MailDraft, MailDraftRevision, MailOutbox } from '../modules/mailbox/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { HandoverItem, Invitation, Notice, Office, OfficeAssignment, OfficePermission, OfficeTask, OfficeTransfer, TransferApproval, TransferGroup } from '../modules/offices/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { File, FileUpload, FileUploadPart } from '../modules/files/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { Candidate, Membership, MembershipStatus, Person } from '../modules/members/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { PersonLevel, PersonTitle } from '../modules/levels/entities.ts'
// oxlint-disable-next-line no-restricted-imports -- same reason
import { InstallationPlan, InstallationChair, InstallationItem, InstallationMail } from '../modules/installation/entities.ts'
import { Job } from './db/job.ts'

// The ORM names a column's type object by its class name, and the build shortens class names: a bigint column then got the name of an entity's class ("D") and discovery refused it.
Object.defineProperty(types.bigint, 'name', { value: 'BigIntType' })

// Shared by the app and the migration generator, so both always see the same models.
/** MikroORM options for either family. MariaDB and MySQL use utf8mb4_bin so comparisons are exact; times are always UTC. */
export const ormOptions = (postgres: boolean) => ({
  entities: [PilotEvent, AuditEntry, LodgeSettings, InstallationSettings, Job, User, SignInChallenge, Session, SignInGate, Presence, Passkey, PasskeyChallenge, Office, OfficeAssignment, OfficePermission, OfficeTransfer, TransferApproval, TransferGroup, HandoverItem, OfficeTask, Notice, Invitation, InstallationPlan, InstallationChair, InstallationItem, InstallationMail, Meeting, MeetingItem, MeetingWorkType, Minutes, MinutesVersion, MeetingSummons, MeetingRecipient, MeetingReply, MeetingAttendance, File, FileUpload, FileUploadPart, Person, Membership, MembershipStatus, Candidate, PersonLevel, PersonTitle, LodgeYearDate, LodgeYearReminder, ClearanceRequest, Mailbox, MailboxGrant, MailboxClientGrant, MailboxFolder, MailboxThread, MailboxMessage, MailDraft, MailDraftRevision, MailOutbox, MailAttachment],
  extensions: [Migrator],
  ensureDatabase: false,
  forceUtcTimezone: true,
  ...(postgres ? {} : { charset: 'utf8mb4', collate: 'utf8mb4_bin' }),
})
