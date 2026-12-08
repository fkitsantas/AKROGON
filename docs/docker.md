# Akrogon on your own computer (Docker)

**Status: Partially implemented.** It has been built and run, with automatic checks, on one Arm computer. What was run, and what was not, is in [What has been tested](#what-has-been-tested). The design is in [deployment-strategy.md](deployment-strategy.md#the-docker-package).

This route needs no hosting plan. A computer that stays switched on runs Akrogon and its database. You look after that computer, the updates and the backups. If the computer is lost and you have no backup, the lodge's records are lost.

**Akrogon cannot yet be used by a lodge on any route.** The setup wizard (step 4 below) and the sign-in are built, but the lodge's own pages are not. The wizard has run only in automated tests, never on a real computer or a browser with a screen reader. What this package does today is run the same program as the cPanel route and keep it, its database and its updates safe.

## What you need

- Windows 10 or 11, macOS or Linux, with [Docker Desktop](https://docs.docker.com/desktop/) (Windows, macOS) or Docker Engine with the Compose plugin (Linux). Docker Desktop must be running.
- About 3 GB of free disk space and 2 GB of free memory.
- To reach the site from outside your home or lodge, a domain name on Cloudflare (free). See [Reaching it from outside](#reaching-it-from-outside).

## 1. Get the files

On [akrogon.org](https://akrogon.org) download, for one version:

1. `akrogon-<version>.zip` and `akrogon-<version>.zip.sha256`
2. `akrogon-<version>-source.zip` (the source code)

Unpack the source code (`akrogon-<version>-source.zip`). Inside it is a folder called `docker`. Put only `akrogon-<version>.zip` and `akrogon-<version>.zip.sha256` into that folder, beside `compose.yaml`; not the source zip, which would count as a second release. Do not unpack `akrogon-<version>.zip`. **Only one version may be there.** With two zips the build stops with the message "the docker folder must hold exactly one akrogon-<version>.zip"; remove the other zip and its `.sha256` file.

## 2. Say where it will be reached

In the `docker` folder, copy `env.example` to a new file called `.env` (note the dot) and open it in a text editor. For use on this computer only, leave it as it is. Otherwise change `AKROGON_HOSTS` to the web address of the lodge, such as `lodge.example.org`. Nothing in this file is secret. **This file decides the web addresses.** To change them later, change it and run `docker compose up -d`, then `docker compose restart app`; setup changes the saved addresses only when they differ from this file.

## 3. Start it

Open a terminal in the `docker` folder (Windows: PowerShell, or right-click the folder and choose Open in Terminal). Then:

```
docker compose up -d --build
```

The first time it builds the program from the zip, which takes a few minutes. It checks the zip against the `.sha256` file and stops with a message if they differ. It then makes the secrets (the database passwords and the keys the program uses to talk to itself), starts the database, the program and a small scheduler, and waits until the program answers.

The secrets are made on your computer, inside Docker's storage, and are never in the `docker` folder, in the image or in a log. You will not need to type them, except the setup code (step 4) and the pilot secret (step 5).

Open <http://localhost:8080/pilot>.

## 4. Set up Akrogon

This package writes its own settings (the web address, the database and the secrets) before it starts, so the wizard begins at **Make the tables**. Open <http://localhost:8080/setup>. It asks for a setup code. Show it with:

```
docker compose exec app cat /akrogon/shared/setup-code.txt
```

Paste the line into the page, make the tables, set up email (you may skip it), then sign in and press the button that makes you the Administrator. The code is deleted and setup closes for good. Email is probably not set up on your own computer, so use the recovery file to sign in, as in step 5. To start again on purpose, remove the Akrogon tables in the database (`docker compose exec db` has the database tool), then open `/setup`.

## 5. Sign in to the pilot pages

The pilot pages ask for a code. Show it with:

```
docker compose exec app node -p "require('/akrogon/shared/config.json').pilotSecret"
```

Copy it into the page. Treat it like a password.

**Signing in as the Administrator, if you did not do it in the wizard.** The pilot secret opens the Updates, Backups and Settings pages only until somebody is the Administrator. To become one, open <http://localhost:8080/sign-in>. Email is probably not set up on your own computer, so use the recovery file instead: make the file `recover` in the shared folder with your email address as its only line

```
docker compose exec app sh -c 'echo you@example.org > /akrogon/shared/recover'
```

press **I made the file** on the page, then read the code Akrogon wrote

```
docker compose exec app cat /akrogon/shared/recover-code
```

and enter it. Then press the button that makes you the Administrator (within 15 minutes, in the same browser where you entered the pilot secret). The sign-in cookies need HTTPS. Safari does not keep Secure cookies on plain `http://localhost`, so use Chrome, Firefox or Edge there. This is from the browsers' documented behaviour and has not been tested by us. The recovery file, the session lengths and the limits are provisional until the owner confirms them.

## Stopping, starting and where the data is

| You want to | Command |
|---|---|
| Stop everything, keeping all data | `docker compose stop` |
| Start it again | `docker compose up -d` |
| Remove the containers, keeping all data | `docker compose down` |
| See what it says | `docker compose logs app` |
| Restart only the program | `docker compose restart app` |

The data is in Docker volumes: `akrogon_home` (the program, its versions, configuration, keys, uploads and backups), `akrogon_db` (the database) and three small ones, `akrogon_db-secrets`, `akrogon_tick-secret` and `akrogon_tunnel-secret`, each seen only by the one service that needs it. They stay when the containers are removed, rebuilt or updated, and when the computer restarts: the containers start again by themselves once Docker is running.

> **These delete the lodge's records, and cannot be undone:**
> `docker compose down -v` (or `--volumes`), `docker volume rm`, `docker volume prune`, `docker system prune --volumes`, and "Clean up data" or "Reset to factory defaults" in Docker Desktop.
> Never run them without a backup you have checked, kept on another computer.

Stopping takes up to two minutes if a job or backup is running: Docker waits for it to finish.

## Backups

Do these regularly, and keep the files on another computer or a USB stick that is not left plugged in. Akrogon's own backups can be restored from its Backups page. That has not been tried in the Docker package yet, so keep the copies below as well.

Start with a **new, empty folder** for this backup, with a different name each time, so that nothing is copied into an older copy. In the terminal:

```
mkdir backup-1
```

1. **The records.** Open <http://localhost:8080/backups> (signed in as in step 5), make a backup and download it. Move the downloaded file into `backup-1`.
2. **The settings and keys.** Without the keys, passwords saved in Akrogon cannot be read after a restore:
   ```
   docker compose cp app:/akrogon/shared ./backup-1/shared
   ```
   These files are secret. Keep them as safe as the lodge's records, and not on a shared drive.
3. **The whole database,** as a second safety copy. Run these three commands one after the other:
   ```
   docker compose exec db sh -c 'MYSQL_PWD=$(cat /run/secrets/db/db-root-password) mariadb-dump -uroot --single-transaction akrogon > /tmp/akrogon.sql'
   docker compose cp db:/tmp/akrogon.sql ./backup-1/akrogon.sql
   docker compose exec db rm /tmp/akrogon.sql
   ```
   Keep the single quotes. The file holds the lodge's records, unencrypted. The last command removes the copy that was left inside the container.

## Updating

**Akrogon updates itself.** Open <http://localhost:8080/updates>, check, and press **Update now**. The program downloads the new version, checks its signature, switches to it and restarts inside its container within a few seconds. If the new version does not start, does not answer, or only gives errors, the old version is put back by itself. Both are tested in Docker: see below.

The program, its versions and `current.txt` are in the `akrogon_home` volume, so an update is still there after `docker compose down` and `up`. A new zip, image or `docker compose build` **does not** update an installed copy: Docker only supplies the first copy and the operating system under it. To renew that part (security fixes to Node.js), download the newest zip and source, replace the files in the `docker` folder and run `docker compose up -d --build` again. Your data and your installed version are kept.

Make a backup before each update that changes the database; the Updates page says when one does.

## Reaching it from outside

**Not tested by the project.** The tunnel service and these steps follow Cloudflare's documentation and have not been run.

Cloudflare Tunnel lets people reach the computer without opening anything on your router, because the computer calls out to Cloudflare. Traffic passes through Cloudflare, so treat it as a processor of the lodge's data.

1. Put your domain on Cloudflare and, in its Zero Trust pages, create a tunnel. Choose Docker as the type and copy only the **token** (a long text) from what it shows. Add a public hostname for your address, with the service `http://app:3000`.
2. In `.env` set `AKROGON_HOSTS` to the same address (without `https://`).
3. Save the token without it appearing on screen or in any file you can see:
   ```
   docker compose run --rm setup tunnel
   ```
4. In `.env`, remove the `#` in front of `COMPOSE_PROFILES=tunnel`, then run `docker compose up -d`.

The tunnel is switched on **only in `.env`**, and nowhere else, so that `docker compose stop` and `docker compose down` also stop it. Never start it with a `--profile` option: a later `stop` that lacks the same option would leave the tunnel, and with it the public site, running. To switch it off, put the `#` back and run `docker compose up -d --remove-orphans`.

## If something does not work

- Nothing opens: `docker compose ps` should show `app` as healthy. `docker compose logs app` says what is wrong.
- "Unknown web address": the address in the browser is not in `AKROGON_HOSTS`. Change `.env`, run `docker compose up -d`, then `docker compose restart app`.
- The build stops at `COPY akrogon-*.zip`: the two `akrogon-` files are not in the `docker` folder.
- Do not paste logs with secrets into an issue. The program does not write them, but check.

## What is in the package

| File | What it does |
|---|---|
| `compose.yaml` | The services: `setup` (runs first, makes the secrets), `db` (MariaDB), `app`, `scheduler` (calls the tick every 15 minutes) and `tunnel` (optional) |
| `Dockerfile` | Builds the first copy from the zip. Images are pinned to exact versions |
| `main.cjs` | Setup, the supervisor that restarts the program, the scheduler, the health check |
| `listen.cjs` | Lets the program listen inside the container without weakening the launcher's redirect protection |

How it differs from cPanel, and why:

- **Restarting.** On cPanel, Passenger or LiteSpeed notices `tmp/restart.txt`. Here `main.cjs` does, and it starts `app.js` again whenever it ends, within a second (five if it ended within ten seconds of starting). The launcher can put the previous version back and then end itself, so something must start it.
- **Listening.** `app.js` sets `PORT=1` so that the address Next fetches for a Server Action redirect, with the session cookie, leads nowhere. `listen.cjs` is preloaded where the cPanel loader would be: it listens on port 3000 and answers `address()` as a socket path does, so Next keeps `http://127.0.0.1:1`. The pilot's own check passes on it. `app.js` is not changed.
- **Stopping.** Next 16 finishes running requests before it exits, which is how a tick (jobs) or backup completes (checked in its source and by the test). `main.cjs` passes Docker's stop signal on and waits; Docker waits two minutes before it ends what is left.
- **Hardening.** The program runs as an ordinary user (1000), with a read-only file system, no added capabilities and `no-new-privileges`. The database drops all capabilities except three (it reads its password files as root, then becomes the database user), and has `no-new-privileges` too. Each of the database, the scheduler and the tunnel sees only its own secrets volume, read-only. No container has the Docker socket. Only the program is published, on `127.0.0.1`. The database is on a network that has no outside connection and publishes nothing. To let other computers on the network open it, set in `.env` both `AKROGON_PUBLISH=0.0.0.0:8080` **and** `AKROGON_HOSTS` to the address people will type, such as `192.168.1.20:8080` (the program refuses an address it does not know). This is plain HTTP, so do not do it on an untrusted network. **On Linux, Docker's published ports bypass `ufw` and `firewalld`**: a rule that blocks port 8080 there does not apply. Use the router, or keep `127.0.0.1`.

## What has been tested

Run on 8 December 2026 by `npm run test:docker` ([tests/docker.mjs](../tests/docker.mjs)), on an Arm Mac (Apple silicon) with Docker Desktop and Compose, using the build's `node:24-bookworm`, `alpine:3` and `mariadb:11.4` images already on that computer:

- It builds from the release zip and starts, runs `scripts/pilot-check.mjs` against it (the redirect probe, a restart through `tmp/restart.txt`, the tick), and the scheduler's call arrives.
- Only the program is published, on `127.0.0.1`; ordinary user; secrets and files private; the database cannot reach out; no secret appears in the logs, the image history, `docker inspect` or `docker compose config`.
- A request running when the program is stopped finishes, and the program exits with code 0.
- Data, secrets and the installed version survive `docker compose down` and `up`.
- An update from inside the app installs and survives `down` and `up`; a version that cannot start, and one that listens but never answers (killed by the launcher after 45 seconds), are both replaced by the previous version.

GitHub's job runs the same test on x86-64 with the default images.

**Not tested:** Windows and Linux computers followed by a person; the tunnel and `cloudflare/cloudflared:2025.11.1`; email; a day of ticks; restoring a backup; a computer restart.
