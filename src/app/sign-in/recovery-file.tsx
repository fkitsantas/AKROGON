import { RecoveryButton, RecoveryCodeForm } from './forms'
import { RULES } from './words'

// The recovery file, in the clicks of cPanel's File Manager. One component for /sign-in and /setup: `next` is where the page goes after signing in.
// Open when email cannot be used, folded away otherwise.
export function RecoveryFile({ next, open, quiet }: { next?: string; open?: boolean; quiet?: boolean }) {
  return <details className={quiet ? 'how quiet' : 'how sheet'} open={open}>
    <summary>No email arriving?</summary>
    <div className="stack">
      <p>{RULES}</p>
      <h3>Check first</h3>
      <ul>
        <li>Look in the junk or spam folder.</li>
        <li>Check that the address was typed correctly.</li>
        <li>Wait a minute: a message can be slow.</li>
      </ul>
      <h3>If email does not work</h3>
      <p>The person who looks after the hosting account can sign in without email. Akrogon then gives the code through a file on the hosting account instead. It signs that address in and gives it no office.</p>
      <ol>
        <li>In cPanel, open <strong>File Manager</strong>. Open the folder that Akrogon was uploaded to. It contains a folder called <code>shared</code>. Open <code>shared</code>.</li>
        <li>Click <strong>+ File</strong> at the top left. Call the new file <code>recover</code> and click <strong>Create New File</strong>.</li>
        <li>Right-click <code>recover</code>, choose <strong>Edit</strong>, and type the email address that should sign in on the first line, and nothing else.</li>
        <li>Click <strong>Save Changes</strong>, then close the editor.</li>
        <li>Come back to this page and press the first button below, the one that says the file is made.</li>
        <li>In File Manager click <strong>Reload</strong>. A new file called <code>recover-code</code> is there. Open it and copy the code. It works once, for 15 minutes.</li>
        <li>Paste the code into the box below and press the button.</li>
      </ol>
      <RecoveryButton next={next} />
      <RecoveryCodeForm next={next} />
    </div>
  </details>
}
