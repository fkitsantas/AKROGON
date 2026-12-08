# Deploying over FTPS

How maintainers put a tested commit on a cPanel site with one command. Lodges will not need this: they will install the release zip and update from inside Akrogon ([deployment-strategy.md](deployment-strategy.md)).

## On the server

```
<site folder>/            the FTP account's root, outside public_html
  web/current/            the Node.js app root: the live release
  web/slot-a/, slot-b/    the idle release (one of the two exists at a time)
  web/ACTIVE              which slot is live: a or b
  shared/config.json      configuration, never touched by a deploy
```

1. Only files that differ from the idle slot are uploaded to it. A completion marker is written last, so an interrupted upload is never trusted.
2. The slots are swapped by renaming, and `tmp/restart.txt` restarts the app.
3. Before any upload, the script checks with a harmless file that the site folder cannot be downloaded from the website. It tests the website's top level only, so keep the folder outside `public_html`.
4. The script waits until the live site reports the new commit and its page and scripts load. **If not, the previous release goes back.**

A rollback changes the code only. It does not undo database migrations.

**Database changes after a deploy.** A deploy never changes the database. If the new code has migrations, press **Apply migrations** on the pilot page: Akrogon then closes the site to visitors, makes and checks a backup of the tables that exist, and applies the migrations one at a time ([deployment-strategy.md](deployment-strategy.md#upgrades)). If one fails, the site stays closed and the failed page offers the backup; that migration is never run again, and only a restore, offered on that page, leaves that state.

## Set up a site once

1. **cPanel, FTP Accounts:** an account limited to the site folder.
2. **cPanel, Setup Node.js App:** the newest of Node 26, 24 or 22 (22.17 or later), mode *Production*, root `<site folder>/web/current`, startup file `app.cjs` or `app.js` (the release has both). **Do not click "Run NPM Install".**
3. **On your computer:** `brew install lftp`, then create `~/.config/<name>/deploy.env` with mode 600:
   ```
   FTP_SERVER=...
   FTP_USERNAME=...
   FTP_PASSWORD=...
   ```
4. **Configuration:** fill in a copy of `launcher/config.example.json` outside the repository, with mode 600 (`hosts` must include the site's address, or the smoke test after a deploy is refused), then upload it:
   ```
   npm run deploy -- <name> https://site --config ~/.config/<name>/config.json
   ```

## Deploy

```
npm run deploy -- <name> https://site
```

It deploys only from `Development`, with everything committed and pushed. It runs the type check, release build and tests first. Set `TEST_DATABASES` to include the database tests. `--full-upload` ignores what the idle slot holds and sends everything.

## Testing the scripts

`npm test` covers the parts that need no server. `bash scripts/deploy/deploy.test.sh` runs the upload, swap, rollback and interruption cases against an FTP server in Docker.

## akrogon.org

The project's own website (`website/`) is separate from the lodge software and is not in its release zip. It is one Node file with no dependencies and no build step: a start page, and the files installed copies download to update themselves (`/releases/...`, see [releases/README.md](releases/README.md)). It keeps no log of its own and sets no cookie. The FTP account stays in `~/.config/akrogon/deploy.env` (mode 600) on the maintainer's computer, and `npm run deploy` refuses this site by design.

```
<site folder>/            the FTP account's root, outside public_html
  website/                the Node.js app root: app.js and server.cjs. A deployment replaces only these two files
  releases/               every published version and latest.json. Outside website/, so a deployment cannot delete it
```

The website's settings go in cPanel's **Environment variables** list (Setup Node.js App), not in a `config.json` (owner's decision). To try it on this computer: `AKROGON_RELEASES=/some/folder PORT=8080 node website/app.js`. The only one is `AKROGON_RELEASES`, the full path of the `releases/` folder (without it every file is a 404 and the page says that no version is published).

**Set up once** (the host currently shows its "It works!" page):

1. In **Setup Node.js App**, make or change the app for akrogon.org: Node 22.17 or later (24 here), mode *Production*, application root `<site folder>/website`, startup file `app.js`, and the environment variable `AKROGON_RELEASES`. **Do not click "Run NPM Install".**
2. Check that `<site folder>` is not inside `public_html`, as for a lodge site (a file in `releases/` must not be reachable by any address but the ones the website serves).
3. In Cloudflare, add no cache rule for `/releases/`: the website sends `latest.json` as `no-store` and the zips as immutable, and Cloudflare follows that.
4. `npm run deploy:site`, then `npm run publish:release -- preview` for the first version.

**Deploy the website:** `npm run deploy:site` (everything under `website/` committed first). It uploads the two files, restarts the app by `website/tmp/restart.txt` and waits until the live address shows the start page. It does not roll back: the change is two small files, and `git revert` and a new deployment put the old ones back. Published versions are never touched by it. `scripts/deploy/deploy.test.sh` (case 12, in Docker) covers the FTPS steps; `npm test` covers the website's server and the order of a publish without Docker.
