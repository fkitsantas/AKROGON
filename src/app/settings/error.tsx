'use client'

// What the person sees when this page fails in a way it did not expect (the website was waking, the session ended, the connection dropped).
// It says what happened and what to do; the error itself is never shown.
export default function Failed({ reset }: { error: Error; reset: () => void }) {
  return <main className="panel" id="main" tabIndex={-1}>
    <h1>That did not work</h1>
    <p>The page could not finish what you asked. This can happen when the website was asleep and is still waking, when you were signed out, or when the connection dropped. Settings that were already saved are safe.</p>
    <div className="acts"><button type="button" onClick={() => reset()}>Try again</button><a href="/settings">Reload the page</a></div>
  </main>
}
