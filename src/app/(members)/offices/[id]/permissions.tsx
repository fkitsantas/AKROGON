// The Permissions tab of an office: what the holder and a deputy may do, by group.
// Display only: a person who may change them gets boxes, but setPermissions checks again and refuses permissions the person does not hold.

import { SaveBar } from '../../../_ui/SaveBar'
import type { Permission } from '../../../../modules/offices/permissions'
import type { officeAdmin } from '../../../../modules/workspace/service'
import { setPermissionsAction } from '../actions'
import { ActionForm } from '../forms'
import { GROUPS, WORDS } from '../words'

type Admin = NonNullable<Awaited<ReturnType<typeof officeAdmin>>>

// What the holder and a deputy may do, in groups and in plain words, each with what it lets a person do. A person who may change them gets a box for each;
// one they do not hold themselves is shown but cannot be changed (and is sent as it is, so that saving does not take it away).
/** The Permissions tab: what the holder and the deputy may do, one box per permission. Saving checks `offices.manage` in the action (setPermissions). */
export function Permissions({ admin, manage, officeId }: { admin: Admin; manage: boolean; officeId: string }) {
  return <section aria-labelledby="of-perms" className="of-stack">
    <h2 id="of-perms">What this office may do</h2>
    <p className="quiet">Permissions belong to the office, not to the person. Whoever holds it gets them, and loses them when they leave.</p>
    <div className="of-two">
      {(['holder', 'deputy'] as const).map((capacity) => {
        const granted = admin.permissions[capacity]
        const fixed = admin.office.fixed && capacity === 'holder'
        const title = capacity === 'holder' ? 'The holder' : 'A deputy'
        const form = `of-perm-${capacity}`
        return <section key={capacity} className="sheet" aria-labelledby={`${form}-t`}>
          <h3 id={`${form}-t`}>{title}</h3>
          {fixed && <p className="of-fixed"><b>Fixed.</b> The Administrator always may everything.</p>}
          {!manage || fixed
            ? (granted.length === 0 ? <p className="empty">Nothing yet. {title === 'A deputy' ? 'A deputy may do nothing until you allow it.' : ''}</p> : GROUPS.map((g) => {
              const on = g.items.filter((p) => granted.includes(p))
              return on.length > 0 && <div key={g.title} className="of-group"><h4>{g.title}</h4><ul>{on.map((p) => <li key={p}><b>{WORDS[p].label}</b><span className="quiet">{WORDS[p].does}</span></li>)}</ul></div>
            }))
            : <>
              <ActionForm id={form} action={setPermissionsAction} label={`Save the ${capacity} permissions`}>
                <input type="hidden" name="id" value={officeId} /><input type="hidden" name="capacity" value={capacity} />
                {GROUPS.map((g) => <fieldset key={g.title} className="of-group"><legend>{g.title}</legend>
                  {g.items.map((p) => <Box key={p} p={p} on={granted.includes(p)} held={admin.mayGrant.includes(p)} />)}
                </fieldset>)}
              </ActionForm>
              <SaveBar form={form} what={`the ${capacity} permissions`} />
            </>}
        </section>
      })}
    </div>
  </section>
}

/** One permission checkbox. One the person does not hold is disabled and sent as it was, so saving does not take it away. */
function Box({ p, on, held }: { p: Permission; on: boolean; held: boolean }) {
  const words = WORDS[p]
  return <div className="of-perm">
    {!held && on && <input type="hidden" name="permission" value={p} />}
    <label className="check"><input type="checkbox" name={held ? 'permission' : undefined} value={p} defaultChecked={on} disabled={!held} /> <span><b>{words.label}</b><span className="hint">{words.does}</span></span></label>
    {words.heavy && <span className="of-heavy"><b>Be careful.</b> {words.heavy}</span>}
    {!held && <span className="hint">You do not hold this yourself, so you cannot change it.</span>}
  </div>
}
