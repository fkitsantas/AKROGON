// react-dom ships no types in this project (no @types/react-dom, and no new dependency): only what the shared parts use is declared.
declare module 'react-dom' {
  export function useFormStatus(): { pending: boolean }
}
