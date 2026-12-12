import { bodiesAdminView } from '../../../modules/lodge/bodies-admin'
import type { Body } from '../../../modules/offices/permissions'
import { ActionForm } from '../../_ui/ActionForm'
import { Field, Sheet } from '../../_ui/parts'
import { signInOld } from '../handovers/SignInAgain'
import { addBodyAction, closeBodyAction, reopenBodyAction } from './actions'

// The Administrator's own section: add a chapter (or the lodge to a chapter alone), close one, bring one back. Shown only to the holder of the Administrator office; the services
// ask for that again and for a sign-in from the last 15 minutes, so showing it decides nothing.
export async function BodiesAdmin({ body }: { body: Body }) {
  const view = await bodiesAdminView()
  if (!view) return null
  const old = await signInOld()
  const here = body === 'lodge' ? 'lodge' : 'chapter'
  return <>
    {view.addable.map((b) => <Sheet key={`add-${b}`} title={`Add the ${b}`} id={`add-${b}-h`}>
      <p className="quiet">{b === 'chapter' ? 'This installation runs a lodge. Add its chapter and both are run from here.' : 'This installation runs a chapter. Add the lodge and both are run from here.'} The {b} starts with its usual offices, all empty: nobody gains access until you seat them.{old && ' This needs a sign-in from the last 15 minutes.'}</p>
      <ActionForm action={addBodyAction} label={`Add the ${b}`} working="Adding…">
        <input type="hidden" name="body" value={b} />
        <Field label={`Name of the ${b}`} hint={b === 'chapter' ? 'For example Chapter of Fidelity' : 'For example Lodge of Fidelity'}><input name="lodgeName" maxLength={120} required autoComplete="off" /></Field>
        <Field label={`Number of the ${b}`} hint="For example No. 3"><input name="lodgeNumber" maxLength={16} required autoComplete="off" /></Field>
        <fieldset className="pick">
          <legend>How the blue of the lodge and the red of the chapter meet</legend>
          <label><input type="radio" name="joinStyle" value="soft" defaultChecked /> A soft edge, where one colour fades into the other</label>
          <label><input type="radio" name="joinStyle" value="line" /> A thin gold line between them</label>
        </fieldset>
      </ActionForm>
    </Sheet>)}
    {view.open.length > 1 && <Sheet title={`Close the ${here}`} id="close-h">
      <p className="quiet">Closing ends every seat in the {here}&rsquo;s offices and archives them. Nobody of the {here} can open anything of it any more, and its history stays. A handover that is still open stops it. You can bring the {here} back later, with its offices and no one in them.{old && ' This needs a sign-in from the last 15 minutes.'}</p>
      <ActionForm action={closeBodyAction} label={`Close the ${here}`} tone="danger" working="Closing…">
        <input type="hidden" name="body" value={here} />
      </ActionForm>
    </Sheet>}
    {view.closed.map((b) => <Sheet key={`back-${b}`} title={`Bring the ${b} back`} id={`back-${b}-h`}>
      <p className="quiet">The {b} was closed. Bringing it back gives it its offices again and no one in them.{old && ' This needs a sign-in from the last 15 minutes.'}</p>
      <ActionForm action={reopenBodyAction} label={`Bring the ${b} back`} working="Bringing it back…">
        <input type="hidden" name="body" value={b} />
      </ActionForm>
    </Sheet>)}
  </>
}
