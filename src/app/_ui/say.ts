// The page's two live regions (drawn by Shell and Solo, there from the first paint): a result that has no visible message beside its control is said
// here, once. Never create a role="alert" element per message. The text is set a moment after it is cleared, so it is read even when the node is new.
// If a message is visible beside the control, make that the live region instead: one voice only.
export const say = (text: string, urgent = false): void => {
  const region = document.getElementById(urgent ? 'alerted' : 'said')
  if (!region) return
  region.textContent = ''
  setTimeout(() => { region.textContent = text }, 60)
}
