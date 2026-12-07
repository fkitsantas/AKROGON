import type { ReactNode } from 'react'

export const metadata = { title: 'Akrogon pilot', robots: { index: false } }
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en-GB"><body style={{ font: '1rem/1.5 system-ui', maxWidth: '60rem', margin: '2rem auto', padding: '0 1rem' }}>{children}</body></html>
}
