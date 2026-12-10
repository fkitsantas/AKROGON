// The page's two live regions (drawn by Shell and Solo, there from the first paint): a result that has no visible message beside its control is said
// here, once. Never create a role="alert" element per message. If a message is visible beside the control, make that the live region instead.
// Polite messages go through a small queue, one every 1.5 seconds, so two close together are both said; an urgent one goes at once to the alert region.
const GAP = 1500
const queue: string[] = []
let running = false
const next = () => {
  const text = queue.shift()
  const region = document.getElementById('said')
  if (text === undefined || !region) { running = false; return }
  region.textContent = ''
  setTimeout(() => { region.textContent = text }, 60) // set a moment after, so it is read even when the node has just been drawn
  setTimeout(next, GAP)
}
/** Says `text` once in the page's polite live region (queued), or with `urgent` at once in the alert region. Client only. */
export const say = (text: string, urgent = false): void => {
  if (urgent) {
    const region = document.getElementById('alerted')
    if (!region) return
    region.textContent = ''
    setTimeout(() => { region.textContent = text }, 60)
    return
  }
  queue.push(text)
  if (!running) { running = true; next() }
}
