# Update and backup

**Status: *Tested* on all five database versions ([#36](https://github.com/fkitsantas/AKROGON/issues/36), [#46](https://github.com/fkitsantas/AKROGON/issues/46), [#47](https://github.com/fkitsantas/AKROGON/issues/47)) and tried on one real host with a very small database only, but these screens are in no published version yet (0.0.6 has an older Updates page with no backup and no maintenance page).**

Akrogon keeps all the lodge's records in its database. A backup is a copy of all of them. This guide is for the Administrator. For the Docker route, see also the [Docker guide](../docker.md).

You need to be signed in as the Administrator. After signing in at `/sign-in`, the page shows links to **Settings**, **Backups**, **Updates** and **History**. If you cannot sign in, see [Sign-in help](sign-in-help.md).

## Making a backup

1. Open `/backups` on your website (or click **Backups** on the sign-in page).
2. Click **Make a backup now**.

You should see "The backup ... was made and checked", and the new backup at the top of the list, with its date and time (UTC), the Akrogon version and its size. If you see "A backup or an update is already being made", wait a few minutes and try again. If you see "There is not enough free disk space", free some space in cPanel File Manager. If you see "The backup took too long for this hosting", try again later, and if it keeps happening write to support@akrogon.org.

Akrogon keeps one backup on the hosting account, in `shared/backups`. A new backup is made beside it and, only when it is complete and checked, replaces it, like the two slots of a deploy: a backup that fails or is cut off leaves the current one as it was. The backup an update or a failed migration waits on is kept as well until that is over. A backup there is not a safe copy: if the hosting account is lost, so is it. Download one now and then: that download is your copy away from the server.

## Downloading a backup and where to keep it

1. On `/backups`, click the date and time of the backup you want.
2. Your browser saves a file such as `akrogon-20261208T103000123Z-0.1.0.ndjson.gz` (the date, time and version in the name differ). Do not open or unzip it.

You should see the file in your browser's downloads. If the browser shows an error or a sign-in page instead, sign in again and retry.

Keep it like the lodge's own records, because it holds them all, including members' details:

- Keep at least two copies, in two different places: for example the Secretary's computer and a memory stick kept elsewhere.
- Do not put it on the lodge's website, in `public_html`, or in a shared folder that other people can open.
- Do not send it by email.
- Keep one from before every update, and one a month. Delete old ones only when a newer one is safely kept.

## Restoring a backup

Restoring replaces **everything** in the database with the backup. **Whatever was recorded after the backup was made is lost.** Akrogon first makes a fresh backup of the site as it is now and keeps it, and the site is closed to visitors while it works. It is meant for a bad mistake or a failed update, not for undoing a small error.

1. Open `/backups`.
2. Find the backup you want. If you have it only on your computer and not in the list, you cannot restore it from this page.
3. Next to it, type **RESTORE** in the box "Type RESTORE to confirm" and click **Restore**.

You should see "The backup was put back", with the name of the fresh backup of the site as it was before. **Download that one too**: later backups replace it. Every sign-in ended with the restore, yours included. Click **Sign in again** and sign in.

- If the page says "The word was not typed as shown", type RESTORE in capitals and try again.
- If it says the site is closed and offers **Open the maintenance page**, follow [the section below](#when-the-maintenance-page-appears).
- If the backup is of an older version, the Backups page says that database changes are waiting. Apply them from **Updates**: see below.
- A backup made on one kind of database (MariaDB or MySQL, or PostgreSQL) cannot be put back on the other. A backup made by a newer Akrogon cannot be put back on an older one.

**Restoring into a new installation.** The setup screens cannot do this. Finish setup first (a new Administrator is made), then restore from `/backups`. The restore replaces everything, so afterwards sign in as someone who held an office in the old installation.

## Installing an update

1. Open `/updates`. It shows the version that is running.
2. Click **Check for updates**. Akrogon asks only for the newest version number. It sends nothing about the lodge.
3. If a newer version is available you see "Akrogon (version) is available" and a list of what changed. Read it.
4. Click **Update now**.

If the update does not change the database, you should see "Starting version ... This page reloads when it is ready." It takes seconds to a minute. If the page says the new version has not answered, reload it after a few minutes. If the new version cannot start, Akrogon puts the previous one back by itself, and the Updates page then says "Version ... did not work on this site, so the previous version was put back."

**If the update changes the database**, the page says so before you click. Akrogon then makes a checked backup first (this can take a few minutes) and closes the site to visitors. You then go to the maintenance page to finish. Follow the next section.

If **Update now** is not shown, the Updates page says why, for example "Updates are switched off in the configuration", or that this version needs a newer Node.js. In the second case, choose a newer version in cPanel's **Setup Node.js App**, then try again.

## When the maintenance page appears

Visitors see a page asking them to come back later. This is on purpose: it means an update or a database change is in progress, or did not finish. Nothing is lost at this point. Do not delete files in `shared`.

1. Open `/maintenance` on your website.
2. It asks for the **Maintenance code**. In cPanel **File Manager**, open `akrogon`, then `shared`, then right-click **`maintenance-code.txt`** and choose **View**. It is one line of 32 characters, the numbers 0 to 9 and the letters a to f. Copy it into the box and click **Open**.

You should see the heading **Maintenance** and the version that is running. What you do next depends on what the page says:

| The page says | What to do |
|---|---|
| A backup is being made. | Wait. The page reloads by itself every few seconds. If it stays so for more than a few minutes, reload, and try the update again from `/updates`. |
| **Ready to apply the database changes** | Click **Download it** to save the backup, and keep it safe. Then click **Apply the database changes**. It takes seconds to a few minutes. The site opens again when it is finished. **Make a new backup first** makes another backup before you go on. **Go back to version ...** (if shown) cancels the update before anything is changed. |
| **Applying the database changes** | Wait. The page reloads by itself. If nothing moves for two minutes, the page will say that the work stopped. |
| **A database change did not finish** | The database may be partly changed and must not be changed again. Your records are in the backup made before the update: click **Download it** and keep it. Then click **Restore the backup**. This puts back the backup and the previous version. Everything recorded after that backup was made is lost, but nothing was recorded since the site closed. If there was no backup (a first installation with nothing in it), you can click **Remove the Akrogon tables and start again**. |
| **Restoring** | Wait. The page reloads by itself. If it says the restore stopped before it finished, click **Run it again**. |
| The site is not in maintenance. | Nothing to do. Open the site's pages again. |

If the page says to restart the app in your hosting control panel, open **Setup Node.js App** and click **Restart**, then reload the page.

If you are stuck, do not delete anything. Write to support@akrogon.org and say which words the page shows. Never send the maintenance code or a backup file.

## Related

- [Install on cPanel](install-cpanel.md)
- [Sign-in help](sign-in-help.md)
- [Releases and updates](../releases/README.md): how an update is checked and signed
- [Deployment strategy: backup and recovery](../deployment-strategy.md#backup-and-recovery), for developers
