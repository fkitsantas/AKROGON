import type { Look } from '../../../modules/lodge/schemas'
import { ActionForm } from '../../_ui/ActionForm'
import { Sheet } from '../../_ui/parts'
import { lookAction } from './actions'

const CHOICES: { id: Look; name: string; about: string }[] = [
  { id: 'full', name: 'Lodge room', about: 'The page in deep blue, cards off-white, a floor of black and white tiles.' },
  { id: 'original', name: 'Daylight', about: 'A pale blue page, clear pale glass, a floor of blue and white tiles.' },
]

// One choice for the whole lodge. Each picture is drawn in CSS from the look's own colours (data-look), in light or dark as this person's device is.
// A radio group in an ordinary form: it works with the keyboard and without script.
export function LookChoice({ current, readOnly }: { current: Look; readOnly: boolean }) {
  const now = CHOICES.find((c) => c.id === current)
  if (readOnly) return <Sheet title="Look" id="look-h"><p>Every page uses the look <b>{now?.name}</b>. The Administrator can change it.</p></Sheet>
  return <Sheet title="Look" id="look-h">
    <p className="quiet">The look of every page, for everyone who uses this lodge&rsquo;s Akrogon. The layout and what each page does stay the same.</p>
    <ActionForm action={lookAction} label="Save the look" working="Saving…">
      <fieldset className="pick looks"><legend>Choose a look</legend>
        {CHOICES.map((c) => <label key={c.id}>
          <span className="floor pic" data-look={c.id} aria-hidden="true" />
          <input type="radio" name="look" value={c.id} defaultChecked={c.id === current} />
          <span>{c.name}<span className="hint">{c.about}</span></span>
        </label>)}
      </fieldset>
    </ActionForm>
  </Sheet>
}
