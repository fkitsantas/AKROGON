# Personal data and erasure

**Status: *Implemented* ([#94](https://github.com/fkitsantas/AKROGON/issues/94), step P8, [#134](https://github.com/fkitsantas/AKROGON/issues/134)). Its database tests ran on MariaDB 10.11 and PostgreSQL 17 (10 December 2026). Not tried on a real host.**

This guide is for the Secretary (or whoever holds the permission **Erase a former member's data**, `members.delete`) and for members who want their own data.

## A member's own data

A member whose sign-in is linked to their record opens **Your record** (`/me`) and presses **Download my data**. They get one file with their record (names, email), their sign-in (the address, when each browser session started and was last used, when it last asked who is online, and whether they chose to appear offline), their memberships with every status and date, their degrees and their title. It needs a sign-in from the last 15 minutes. Nobody else's data is in it, and no officer is told. Files are not part of it: nobody's opening of a file is recorded.

## Erasing a former member

The lodge and the chapter are two separate bodies, and a person who belongs to both acts in each on their own ([#134](https://github.com/fkitsantas/AKROGON/issues/134), owner's decision of 10 December 2026). So erasing is done **in one body at a time**, by that body's officer, with that body's right.

1. The person's membership **in this body** must have ended (resigned, ceased, excluded, deceased or transferred out). The Secretary records that first on the member's page. The other body's membership does not matter.
2. The person's sign-in must not hold an office of this body, and no open handover or Installation may name them. Hand the office over, or finish or cancel the handover, first. (If this is the last body that has the person, the sign-in must hold no office at all.)
3. On the member's page press **Erase the personal data**. You need the right in this body and a sign-in from the last 15 minutes. You cannot erase yourself: another officer must.

What goes **in this body**: its membership is marked erased and unlinked from the sign-in, the body's pages show the person as "Former member", and the name copied into this body's records (who added a file, who set a degree or a status) becomes "Former member". This includes a person who was unlinked from their sign-in before the erasure: Akrogon finds their sign-in from the history entry that recorded the link. A link made after the backup that a restore brought back is not in that history, so for a person unlinked in that gap the copied names stay; Akrogon cannot find them, and says so here rather than promise otherwise.

What goes **only when no other body still has the person**: the name (it becomes "Former member" and a short number), the known-as name, the email, the link to the sign-in, the sign-in's address, its sessions (and with them the last time it asked who is online), unused invitations and codes, notices, and the choice to appear offline. While the other body still has them, these stay for it: the other body erases them in its turn.

What stays, so that the records remain true: the membership, its dates and statuses, the degrees, the membership number, and **the history**. The history is add-only and is never rewritten: it keeps the name it holds, and each action keeps the id of the person who did it. One history entry says that an erasure was made in this body, with the person's id and no other detail.

## What erasure cannot reach

- **Backups.** A backup made before the erasure still holds the data. Akrogon keeps one backup on the server, until a newer one replaces it; make a new backup after an erasure if you want the old one gone. Any backup copy somebody has downloaded cannot be recalled.
- **A restore.** Akrogon keeps a list of erasures in `revocations.jsonl` in its shared folder, outside the database and the backups: the person's id, the body and the time, no name. When an older backup is restored, the data of an erased person comes back first and is erased again, in each body it was erased in, before the site opens (or, for a backup of an older release that still has database changes waiting, when those changes are applied). Meanwhile the site is open, but the person cannot sign in, and their record already shows "Former member"; only the copies of their name in files, degrees and statuses stay until the Administrator applies the changes on the Updates page. The list is only as good as the folder: if the hosting account's shared folder is lost or replaced, an older backup brings the person back and nobody erases them again. A crash in the moment between writing the line and finishing the erasure can leave a line for an erasure that did not happen; a later restore then erases that person, whom an officer had meant to erase.
- **Files.** A file a former member added stays: it belongs to the body. Its metadata can hold names (a PDF's own properties), which Akrogon does not look at.
- **Clearance requests.** A request keeps only the sign-in id and office of the Treasurer who stated the standing, never a name or an address; the name is read when the request is shown, and becomes "Former member" once the Treasurer is erased. The member's own name on a request is read from the record, so it too is "Former member" once erased.
- **Minutes.** The name of the person who wrote a version of the minutes becomes "Former member" in the same way as the name on a file. A PDF of minutes that was already made keeps the names it was printed with (the author and the Master or First Principal who presided): Akrogon does not make it again or look inside it. Remove the PDF from Files if the name must go.
- **Names in history.** The history is add-only, so a former officer's name stays in the entries they made; a handover that was completed keeps only ids.
- **The hosting account and the email provider.** Mail that was sent is in the mailboxes of whoever received it.

How long a lodge keeps the data of a former member is the lodge's decision. This guide is not legal advice.
