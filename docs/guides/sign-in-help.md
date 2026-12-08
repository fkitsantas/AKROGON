# Sign-in help

**Status: *Tested* on all five database versions ([#56](https://github.com/fkitsantas/AKROGON/issues/56), [#60](https://github.com/fkitsantas/AKROGON/issues/60)), and an emailed code worked on one real host, but the recovery file was not tried there, and these screens are in no published version; the limits below are *provisional* and the owner has not yet confirmed them.**

There are no passwords in Akrogon. You enter your email address, and Akrogon sends a code to it. This guide is for what to do when that does not work. To install, see [Install on cPanel](install-cpanel.md).

**Signing in only proves that the address is yours.** It gives no access to anything. The lodge must give a person an office first. A person who has signed in and sees "It gives no access" has nothing wrong with their sign-in.

## No email arrives

Akrogon shows the same message whether or not it sent a code: "If that address can be used, a code has been sent to it." So the page cannot tell you. Check, in this order:

1. **Wait two minutes.** Mail can be slow.
2. **Look in the spam or junk folder.** The email is called "Your Akrogon sign-in code" and holds a number of 8 digits.
3. **Check the address you typed**, letter by letter. A mistake gets no error message, and the code goes nowhere.
4. **Check that email is set up.** The Administrator can open `/settings`. If email is not set up, the page says so in bold, and no code can be sent. Setting it up is described in [Install on cPanel, step 16](install-cpanel.md#part-2-the-setup-screens). If you skipped it, use the recovery file below.
5. **Check the limits** in the next section. If you asked for a code a moment ago, wait a minute.
6. **Ask again once**, then use the newest email only. Asking again cancels the earlier code in the same browser.

If it still does not arrive, the mailbox that Akrogon sends from may have a wrong password or be blocked by the host. The Administrator can use the recovery file, then check the mailbox in cPanel.

## The code does not work

- A code works **once**, for **10 minutes**, in the **same browser** where you asked for it. Do not ask in one browser and type the code in another, and do not clear the browser's cookies between the two.
- You have **5 tries**. After that, ask for a new code.
- Type the 8 digits only. Spaces are ignored.
- The page says "That code did not work. Check it, or ask for a new one." for every kind of failure, on purpose.

## The limit is used up

To stop strangers filling a mailbox, Akrogon limits how many codes it sends. The page does not say when a limit has been reached: it shows the same message as always, and no email comes.

| Limit | Value (provisional) |
|---|---|
| Between two codes to one address | 60 seconds |
| Codes to one address | 5 in an hour |
| Codes sent by the whole installation | 30 in an hour (addresses that hold an office are not counted) |

Wait, and try again. An hour after the first of the codes counted, space is free again. Hosts also limit mail: many allow about 40 messages an hour, which is why the installation limit is lower. If you reach a limit often, tell support@akrogon.org.

A limit never stops the **recovery file** below.

## The recovery file, step by step

Use it when email does not work and you control the hosting account. It signs one address in, and **gives that address no office**. It uses a short-lived code kept in a file instead of an email. It is on the sign-in page and on the setup page, under "If email does not work".

1. In cPanel, open **File Manager**. Open the folder that Akrogon was uploaded to (usually `akrogon`). It contains a folder called `shared`. Open `shared`.
2. Click **+ File** at the top left. Call the new file `recover` (no dot, no ending). Click **Create New File**.
3. Right-click `recover`, choose **Edit**, and type the email address that should sign in on the **first line**, and nothing else.
4. Click **Save Changes**, then close the editor.
5. Go back to the Akrogon page and click the button **I made the file**.
   You should see the message "If the file recover was there, with an address on its first line, Akrogon has used it and made the file recover-code in the same folder." The page says the same whatever happened to the file.
6. In File Manager, click **Reload**. The file `recover` has gone and a new file `recover-code` is there. Open it with **View** or **Edit**. The first line is the code, 24 letters and numbers in groups of four with hyphens. The second line is the address.
7. Copy the first line. Paste it into the box **Recovery code** and click **Use the recovery code**. Capitals or small letters do not matter, and neither do the hyphens.

You should be signed in, and the page changes. The code works once, for 15 minutes.

If `recover-code` does not appear:

- The first line of `recover` may not be one plain email address. The file is removed when it cannot be used. Make it again, with the address alone on the first line.
- A code made less than 15 minutes ago may still exist. Pressing the button again changes nothing then. Use that code, or delete `recover-code` in File Manager and press the button again.
- The folder must be `shared` inside the Akrogon folder, not another one.

Control of the hosting account is already full control of the lodge's records, so this gives nobody new power. Each use is written in the history.

## Starting setup again on purpose

Setup closes for good once the first Administrator exists, so that nobody else can claim an installation. Whoever controls the hosting account can open it again by hand. **The new installation starts empty.** These steps delete nothing: the old records stay in the old database and the old folder.

If the first installation failed and the site shows the maintenance page, there is an easier way: open `/maintenance`, enter the maintenance code (see [update and backup](update-and-backup.md#when-the-maintenance-page-appears)) and click **Remove the Akrogon tables and start again**. That button appears only for a first installation that has nothing in it.

Otherwise:

1. **Download your backups** if you can still sign in: see [Update and backup](update-and-backup.md#downloading-a-backup-and-where-to-keep-it).
2. In cPanel, make a **new, empty database** and its user, as in [Install on cPanel, step 5](install-cpanel.md#part-1-in-cpanel). Do not empty the old one.
3. In **Setup Node.js App**, click **Stop App** next to Akrogon.
4. In **File Manager**, open `akrogon`. Right-click `shared`, choose **Rename**, and call it `shared-old`. It holds the old settings, keys and backups. Do not delete it.
5. Make a new folder called `shared` in the same place, and set its permissions to `700`.
6. Copy the file `config.example.json` from `shared-old` into the new `shared`. Copy nothing else: Akrogon treats the folder as a new installation only if it holds nothing more. If the file is missing, take it from the release zip.
7. In **Setup Node.js App**, click **Start App**. Open `/setup` on your website. You should see "Enter the setup code", and a new `setup-code.txt` in `shared`. Follow [Install on cPanel, from step 10](install-cpanel.md#part-2-the-setup-screens), with the new database.

The scheduled task needs its `tick-header` file again (step 20 of the installation guide). Keep `shared-old` and the old database until you are certain that you need nothing from them. The Docker route has its own instructions in [the Docker guide](../docker.md).

## Still stuck

Write to support@akrogon.org. Say which page you are on and what words it shows. Never send a code, a password, the setup code or a backup file.

## Related

- [Install on cPanel](install-cpanel.md)
- [Update and backup](update-and-backup.md)
- [Authentication and permissions](../authentication-and-permissions.md): the design, for developers
