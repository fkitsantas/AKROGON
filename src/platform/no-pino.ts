// Stands in for pino, imapflow's default logger. platform/imap.ts always passes `logger: false`, so this is never called.
export default function pino(): never { throw new Error('The default logger of imapflow is not installed') }
