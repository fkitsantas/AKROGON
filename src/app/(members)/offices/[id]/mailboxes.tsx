import { Dialog } from '../../../_ui/Dialog'
import { Confirm, Empty, Field } from '../../../_ui/parts'
import type { MailboxView } from '../../../../modules/mailbox/service'
import { ActionForm, CancelForm } from '../forms'
import { connectMailboxAction, pauseMailboxAction, removeMailboxAction, replacePasswordAction, testMailboxAction } from './mailbox-actions'

// The mailboxes of one office, for a person who may connect them. Display only: the service checks again, and it never gives the password, so there is none to show.
// An archived office can still have a mailbox paused or removed, and nothing else. Reading the mail is not here yet. Without script every button is a plain form.
export function Mailboxes({ officeId, list, archived, dialog, here }: { officeId: string; list: MailboxView[]; archived: boolean; dialog?: string; here: (dialog: string) => string }) {
  return <section aria-labelledby="of-mailboxes" className="of-stack">
    <h2 id="of-mailboxes">Mailboxes</h2>
    <p className="quiet">The mailbox is made first in your hosting (cPanel) or with your email provider. Here you tell Akrogon where it is. The password is kept encrypted and is never shown again, to anyone. Being allowed to connect a mailbox does not let a person read its mail.</p>
    {list.length === 0 ? <Empty>No mailbox is connected to this office.</Empty> : <ul className="rows">{list.map((m) => <li key={m.id}>
      <span><b>{m.address}</b><span className="quiet">Receives from {m.imapHost}:{m.imapPort}, sends through {m.smtpHost}:{m.smtpPort}, user {m.username}. A password is saved.</span></span>
      <span className="state">{m.status === 'paused' ? 'Paused' : 'Active'}</span>
      <span className="actions">
        {!archived && <ActionForm action={testMailboxAction} label={`Test connection: ${m.address}`} working="Testing…" tone="plain"><input type="hidden" name="mailbox" value={m.id} /></ActionForm>}
        <ActionForm action={pauseMailboxAction} label={`${m.status === 'paused' ? 'Start' : 'Pause'}: ${m.address}`} tone="plain"><input type="hidden" name="mailbox" value={m.id} /><input type="hidden" name="pause" value={m.status === 'paused' ? 'no' : 'yes'} /></ActionForm>
        {!archived && <Dialog id={`pw-${m.id}`} title="Replace the saved password" opener={`Replace password: ${m.address}`} open={dialog === `pw-${m.id}`} href={here(`pw-${m.id}`)}>
          <ActionForm action={replacePasswordAction} label="Save the new password" closes>
            <input type="hidden" name="mailbox" value={m.id} />
            <Field label="New password" hint="The old one cannot be shown. Change it in your hosting first if you are replacing a lost one."><input name="password" type="password" autoComplete="new-password" required maxLength={512} data-first /></Field>
          </ActionForm>
          <CancelForm />
        </Dialog>}
        <Confirm summary={`Remove: ${m.address}…`}>
          <ActionForm action={removeMailboxAction} label="Remove this connection" tone="danger"><input type="hidden" name="mailbox" value={m.id} /></ActionForm>
        </Confirm>
      </span>
    </li>)}</ul>}
    {!archived && <Dialog id="mailbox-new" title="Connect a mailbox" opener="Connect a mailbox" open={dialog === 'mailbox-new'} href={here('mailbox-new')}>
      <ActionForm action={connectMailboxAction} label="Connect the mailbox" closes>
        <input type="hidden" name="office" value={officeId} />
        <Field label="Email address"><input name="address" type="email" autoComplete="off" required maxLength={254} data-first /></Field>
        <Field label="User name" hint="Often the full address."><input name="username" autoComplete="off" required maxLength={254} /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="new-password" required maxLength={512} /></Field>
        <Field label="Receiving server (IMAP)" hint="For example mail.example.org"><input name="imapHost" autoComplete="off" required maxLength={253} /></Field>
        <Field label="Receiving port" hint="Only 993 (secure) is accepted"><select name="imapPort" defaultValue="993"><option value="993">993</option></select></Field>
        <Field label="Sending server (SMTP)" hint="Usually the same name"><input name="smtpHost" autoComplete="off" required maxLength={253} /></Field>
        <Field label="Sending port" hint="465 or 587; the connection is always secure"><select name="smtpPort" defaultValue="465"><option value="465">465</option><option value="587">587</option></select></Field>
      </ActionForm>
      <CancelForm />
    </Dialog>}
  </section>
}
