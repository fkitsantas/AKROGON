'use client'

// What the person sees when a step of this page fails in a way the page did not expect (the host was waking, a session ended, the connection dropped).
// It says what happened and what to do; the error itself is never shown.
export default function Failed({ reset }: { error: Error; reset: () => void }) {
  return <main className="panel" id="main" tabIndex={-1}>
    <h1>That did not work</h1>
    <p>The page could not finish what you asked. This can happen when the website was asleep and is still waking, or when the connection dropped. Nothing that was already saved is lost.</p>
    <div className="acts"><button type="button" onClick={() => reset()}>Try again</button><a href="/setup">Reload the page</a></div>
  </main>
}
