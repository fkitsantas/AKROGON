# Releases and updates

Installed copies of Akrogon update themselves from [GitHub Releases](https://github.com/fkitsantas/AKROGON/releases). **Status: implemented for the pilot; maintenance mode and the backup before a database change are *Implemented* in Phase 1 step 5.** One real update has worked, from 0.0.5 to 0.0.6 on cPanel with Passenger and Node 24 (7 December 2026, 9 seconds). Going back after a bad version is tested locally only. It comes before backup and sign-in, so see the limits below.

## What an Administrator sees

**Updates** shows the running version, whether a newer one is available and what changed, with one **Update now** button. No files are uploaded by hand.

## How an update works

1. Akrogon reads a small signed file that names the newest version. It sends no lodge data.
2. It checks the signature, and that the version is newer, suits the installed Node.js and fits on the disk.
3. It downloads the zip, compares its hash with the signed one and unpacks it into `releases/`. The running version is not touched.
4. It changes `current.txt` and asks the host to restart the app.
5. The new version is accepted once it answers any request. **The launcher puts the previous version back** if it crashes while starting, gives no good answer within 45 seconds, keeps failing its health check, or is stopped by the host before it gives one. The launcher asks for the first answer itself, so a site without visitors is not treated as broken, and visitors cannot undo an update.

The configuration in `shared/` is never changed. The previous release is kept.

**Trust comes from the signature, not from GitHub.** The public key, `release-key.pem`, is inside every release. The private key is only on the maintainer's computer, so a stolen GitHub account cannot put code on a lodge's site.

## Settings

In `shared/config.json`, all optional (an installed copy updating into a version that needs `hosts` goes back by itself if the list is missing, so add `"hosts": ["your.address"]` first):

```json
"updates": { "channel": "stable", "automatic": false }
```

| Setting | Meaning |
|---|---|
| `channel` | `stable` (default): finished releases from `main`. `preview`: test versions too. `off`: never contacts GitHub |
| `automatic` | `true` installs new versions by itself, checked once a day by the scheduled task. Never a version that changes the database |

## Limits

- **A version that changes the database** is installed in maintenance mode, after a checked backup that the old release makes, and its changes are applied from `/maintenance` ([deployment-strategy.md](../deployment-strategy.md#upgrades)). The old "I have backed up" tick box is gone. Going back to the previous release does not undo database changes: after a migration has begun only a restore does, and the maintenance page offers it.
- A copy updating from 0.0.6 uses the old Updates page, which has no maintenance and no backup. The new version starts open; the pilot page's Apply migrations button then makes the backup itself.
- An update puts the launcher of the version you are leaving in place, so a launcher fix takes effect one update later. Versions up to 0.0.6 do not do this: there, replace `app.js` by hand or with a deployment.
- Docker: the same updates and the same return to the previous version work there; see [docker.md](../docker.md). The image is not replaced by an update.
- Someone controlling GitHub or the network could hide new versions from a site, but not install anything.
- If the signing key is lost, installed copies cannot be updated and lodges must install a release by hand. If it is stolen, the same applies after a new key is made. Keep an offline backup of it.

## Publishing a version

Needs the signing key in `~/.config/akrogon-release/signing.key` (mode 600) and the `gh` command, signed in.

1. Raise the version in `package.json` and `package-lock.json`. Use three numbers only, such as `0.1.0`.
2. Write what changed, in plain words for lodges, in `docs/releases/<version>.md`.
3. Commit and push, then run:
   ```
   npm run publish:release -- preview     # from Development
   npm run publish:release -- stable      # from main
   ```

It runs the type check, build and tests first. Never replace the zip of a published version: raise the number instead.
