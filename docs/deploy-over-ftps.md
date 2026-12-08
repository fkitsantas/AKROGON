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

The project's own website is separate from the lodge software and is not built yet. Its settings and secrets go in cPanel's **Environment variables** list (Setup Node.js App), not in a `config.json` (owner's decision). For development they go in `.env.local`, which is never committed. The FTP account stays in `~/.config/akrogon/deploy.env` on the maintainer's computer.
