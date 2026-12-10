# Releases and updates

Installed copies of Akrogon update themselves from akrogon.org (owner's decision of 8 December 2026, [#96](https://github.com/fkitsantas/AKROGON/issues/96)), so that updates do not depend on the repository staying public. **Status: *Implemented*, not *Tested* on a real host: the website and the publishing script exist and their order of work is tested locally, but nothing has been published to akrogon.org yet, and the first copy to update from it has not been tried on a real host. Updating itself is *Implemented* for the pilot, and maintenance mode with the backup before a database change in Phase 1 step 5.** One real update has worked, from 0.0.5 to 0.0.6 on cPanel with Passenger and Node 24 (7 December 2026, 9 seconds). Going back after a bad version is tested locally only. It comes before backup and sign-in, so see the limits below.

## What an Administrator sees

**Updates** shows the running version, whether a newer one is available and what changed, with one **Update now** button. No files are uploaded by hand.

## How an update works

1. Akrogon reads a small signed file that names the newest version, from `https://akrogon.org/releases/latest/download/latest.json` (test versions: `.../releases/download/preview/latest.json`). It sends no lodge data: akrogon.org, its host and Cloudflare see the address the request came from, as with any download, and keep no list of lodges.
2. It checks the signature, and that the version is newer, suits the installed Node.js and fits on the disk.
3. It downloads the zip, compares its hash with the signed one and unpacks it into `releases/`. The running version is not touched.
4. It changes `current.txt` and asks the host to restart the app.
5. The new version is accepted once it answers any request. **The launcher puts the previous version back** if it crashes while starting, gives no good answer within 45 seconds, keeps failing its health check, or is stopped by the host before it gives one. The launcher asks for the first answer itself, so a site without visitors is not treated as broken, and visitors cannot undo an update.

The configuration in `shared/` is never changed. The previous release is kept.

**Trust comes from the signature, not from the website.** The public key, `release-key.pem`, is inside every release. The private key is only on the maintainer's computer and never on akrogon.org, so a person who controls the website (or a stolen hosting account) can hide a version but cannot install one.

## Settings

In `shared/config.json`, all optional (an installed copy updating into a version that needs `hosts` goes back by itself if the list is missing, so add `"hosts": ["your.address"]` first):

```json
"updates": { "channel": "stable", "automatic": false }
```

| Setting | Meaning |
|---|---|
| `channel` | `stable` (default): finished releases from `main`. `preview`: test versions too. `off`: never contacts akrogon.org |
| `automatic` | `true` installs new versions by itself, checked once a day by the scheduled task, also a version that changes the database (after Akrogon's own checked backup, with the site closed briefly; see [deployment-strategy.md](../deployment-strategy.md#upgrades)). Set it on the Updates page |
| `url` | Where the files are (default `https://akrogon.org/releases`). |

## Limits

- **A version that changes the database** is installed in maintenance mode, after a checked backup that the old release makes, and its changes are applied from `/maintenance`, or by the scheduled task when automatic updates are on ([deployment-strategy.md](../deployment-strategy.md#upgrades)). The old "I have backed up" tick box is gone. Going back to the previous release does not undo database changes: after a migration has begun only a restore does, and the maintenance page offers it.
- An update puts the launcher of the version you are leaving in place, so a launcher fix takes effect one update later.
- Docker: the same updates and the same return to the previous version work there; see [docker.md](../docker.md). The image is not replaced by an update.
- Someone controlling akrogon.org or the network could hide new versions from a site. They could also offer an older signed version, as long as it is newer than the installed one, because the signed list (`latest.json`) has no end date. They cannot install anything unsigned. An end date would need somebody to sign the list again regularly; the owner decides whether to add one. Installed copies refuse a redirect from the download site.
- If the signing key is lost, installed copies cannot be updated and lodges must install a release by hand. If it is stolen, the same applies after a new key is made. Keep an offline backup of it.

## Publishing a version

Needs the signing key in `~/.config/akrogon-release/signing.key` (mode 600), `lftp` (`brew install lftp`) and the FTP account in `~/.config/akrogon/deploy.env` (mode 600), the same file and tools as [deploy-over-ftps.md](../deploy-over-ftps.md). The key never leaves this computer.

1. Raise the version in `package.json` and `package-lock.json`. Use three numbers only, such as `0.1.0`. It must be higher than every version already on akrogon.org.
2. Write what changed, in plain words for lodges, in `docs/releases/<version>.md`.
3. Commit and push, then run:
   ```
   npm run publish:release -- preview     # from Development
   npm run publish:release -- stable      # from main
   ```

It runs the type check, build and tests first. Then, in this order:

1. The zip, its `.sha256` and the source (`akrogon-<version>-source.zip`, a `git archive` of the commit, as the AGPL asks) are uploaded to a folder that the website does not serve, which is renamed to `download/v<version>/` only when all three are there. A published version is never replaced: raise the number instead.
2. The script downloads the zip through the public address and checks its hash and size against the signed ones.
3. `latest.json` is uploaded under a name that is not served and renamed into place, the test feed first and, for a stable release, the stable one last. The script reads both through the public address and checks the signature.
4. The git tag `v<version>` is made and pushed. Nothing a lodge needs depends on GitHub.

If it stops before step 3, installed copies still see the old `latest.json`, which stays valid. A publish that stops after the version's folder is in place, but before the lists are written, uses up that version number: it is not reused, so raise the number. The website itself is in the akrogon.org repository and is deployed separately; it serves `<FTP root>/releases`, which a deployment of the site must never touch. It must serve exactly these addresses: `/releases/latest/download/latest.json` (not cached), `/releases/download/preview/latest.json` (not cached) and `/releases/download/v<version>/akrogon-<version>.zip`, `.zip.sha256` and `-source.zip` (immutable).
