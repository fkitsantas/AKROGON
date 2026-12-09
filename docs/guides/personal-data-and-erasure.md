# Personal data and erasure

**Status: *Implemented* ([#94](https://github.com/fkitsantas/AKROGON/issues/94), step P8, [#134](https://github.com/fkitsantas/AKROGON/issues/134)). Its database tests are written and have not run on any server. Not tried on a real host.**

This guide is for the Secretary (or whoever holds the permission **Erase a former member's data**, `members.delete`) and for members who want their own data.

## A member's own data

A member whose sign-in is linked to their record opens **Your record** (`/me`) and presses **Download my data**. They get one file with their record (names, email), their sign-in (the address, when each browser session started and was last used, when it last asked who is online, and whether they chose to appear offline), their memberships with every status and date, their degrees and their title. It needs a sign-in from the last 15 minutes. Nobody else's data is in it, and no officer is told. Files are not part of it: nobody's opening of a file is recorded.

## Erasing a former member

1. Every membership of the person must have ended (resigned, ceased, excluded, deceased or transferred out). Record that first on the member's page.
2. The person's sign-in must not hold an office, and no open handover or Installation may name them. Hand the office over, or finish or cancel the handover, first.
3. On the member's page press **Erase the personal data**. You need a sign-in from the last 15 minutes. You cannot erase yourself: another officer must. A person who belongs to both the lodge and the chapter is erased by an officer who holds the permission in both.

What goes: the name (it becomes "Former member" and a short number), the known-as name, the email, the link to the sign-in, the sign-in's address, its sessions (and with them the last time it asked who is online), unused invitations and codes, notices, and the choice to appear offline. The name copied into the history (who added a file, who set a degree or a status, the name on history entries) becomes "Former member". This includes a person who was unlinked from their sign-in before the erasure: Akrogon finds their sign-in from the history entry that recorded the link. A link made after the backup that a restore brought back is not in that history, so for a person unlinked in that gap the copied names stay; Akrogon cannot find them, and says so here rather than promise otherwise.

What stays, so that the records remain true: the membership, its dates and statuses, the degrees, the membership number, and every history entry. Records belong to offices, and each action keeps the id of the person who did it, without the name. One history entry says that an erasure was made, with the person's id and no other detail.

## What erasure cannot reach

- **Backups.** A backup made before the erasure still holds the data. Akrogon keeps one backup on the server, until a newer one replaces it; make a new backup after an erasure if you want the old one gone. Any backup copy somebody has downloaded cannot be recalled.
- **A restore.** Akrogon keeps a list of erased people in `revocations.jsonl` in its shared folder, outside the database and the backups: the person's id and the time, no name. When an older backup is restored, the data of an erased person comes back first and is erased again before the site opens (or, for a backup of an older release that still has database changes waiting, when those changes are applied). Meanwhile the site is open, but the person cannot sign in, and their record already shows "Former member"; only the copies of their name in the history, files, degrees and statuses stay until the Administrator applies the changes on the Updates page. The list is only as good as the folder: if the hosting account's shared folder is lost or replaced, an older backup brings the person back and nobody erases them again. A crash in the moment between writing the line and finishing the erasure can leave a line for an erasure that did not happen; a later restore then erases that person, whom an officer had meant to erase.
- **Files.** A file a former member added stays: it belongs to the body. Its metadata can hold names (a PDF's own properties), which Akrogon does not look at.
- **Names in history.** The history shows a former officer's name as "Former member"; a handover that was completed keeps only ids.
- **The hosting account and the email provider.** Mail that was sent is in the mailboxes of whoever received it.

How long a lodge keeps the data of a former member is the lodge's decision. This guide is not legal advice.
