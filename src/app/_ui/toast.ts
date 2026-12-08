// A short confirmation, with an Undo where the action can be taken back. `toast` can be called from any client code; the host (Toasts, drawn by Shell) shows it.
// The fact must also be on the page (the new row, the saved value): a toast is a confirmation, never the only record.
export type ToastInput = { text: string; undo?: { label: string; run: () => void } }
export const TOAST_EVENT = 'akrogon:toast'
export const toast = (input: ToastInput): void => { window.dispatchEvent(new CustomEvent<ToastInput>(TOAST_EVENT, { detail: input })) }
