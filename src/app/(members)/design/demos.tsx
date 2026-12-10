'use client'
import { say } from '../../_ui/say'
import { toast } from '../../_ui/toast'

// "Mark done" with an Undo that does not run out: the Undo is a button in the message, and the same thing can be undone from the row.
export function ToastDemo() {
  return <button type="button" className="plain" onClick={() => toast({ text: 'Order the wreaths is marked done.', undo: { label: 'Undo', run: () => say('Order the wreaths is open again.') } })}>Mark an example task done</button>
}
