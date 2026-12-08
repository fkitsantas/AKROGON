import type { ReactNode } from 'react'

// Text of the page's size (a phone zooms in on smaller fields), room for a finger, and text fields under their label.
const controls = 'input,button,select{font:inherit;max-width:100%;box-sizing:border-box}button,select,input:not([type=radio],[type=checkbox]){min-height:2.75rem}label input:not([type=radio],[type=checkbox]){display:block;width:24rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}td,th{overflow-wrap:anywhere}'
// No title here: a page that sets none of its own would get this one, and the setup screens set theirs with a title element.
export const metadata = { robots: { index: false } }
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en-GB"><body style={{ font: '1rem/1.5 system-ui', maxWidth: '60rem', margin: '2rem auto', padding: '0 1rem' }}><style>{controls}</style>{children}</body></html>
}
