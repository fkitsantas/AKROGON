# Install Akrogon on cPanel hosting

**Status: *Tested* in automated tests on all five database versions ([#60](https://github.com/fkitsantas/AKROGON/issues/60)), but not yet on a real cPanel host from an empty account, and not in a published version: the newest published version, 0.0.6, has no setup screens, so a lodge cannot yet follow this guide with a download.**

This guide takes you from an empty cPanel account to the first Administrator. You need no programming. Allow about an hour, most of it waiting. To run Akrogon on your own computer instead of on hosting, use the [Docker guide](../docker.md).

cPanel looks a little different on each host. The names below (File Manager, Setup Node.js App and so on) are the usual ones. If your host uses other words, ask its support to point you to the same tool.

## What you need first

- A hosting plan with cPanel and **Setup Node.js App**, offering Node.js 22.17 or newer. Ask the host before you buy. Everything Akrogon needs is listed in [the hosting requirements](../deployment-strategy.md#cpanel-hosting-requirements-proposed).
- A web address for the lodge on that account, such as `www.your-lodge.org`, or a subdomain.
- An email address of yours that you can read, for the setup test message.

## Part 1: in cPanel

**1. Put the zip in your home folder.**
Download `akrogon-<version>.zip` from the [releases page](https://github.com/fkitsantas/AKROGON/releases). In cPanel, open **File Manager**. Click **Home** (not `public_html`). Click **Upload** and choose the zip.
You should see the zip in your home folder. If not, check that the upload bar reached 100% and click **Reload**.

**2. Extract it.**
Right-click the zip and choose **Extract**, then **Extract File(s)**.
You should see a new folder called `akrogon` in your home folder. Open it. It holds `app.js` and a folder called `shared`. If you do not see them, you extracted in the wrong place: delete the new folder and extract again from your home folder.

**3. Make the shared folder private.**
Right-click `shared`, choose **Change Permissions**, set it to `700` (only you may read, write and open it) and click **Change Permissions**.
You should see `0700` in the Permissions column. If you cannot change it, ask your host.

**4. Check that the web address has HTTPS.**
Open **SSL/TLS Status**. Find your web address. If it has no padlock, select it and click **Run AutoSSL**. Wait a few minutes and reload.
You should see a valid certificate for the address. Without HTTPS, the setup checks will say so.

**5. Make the database.**
Open **MySQL Databases**.

1. Under **Create New Database**, type a name such as `akrogon` and click **Create Database**.
2. Under **MySQL Users**, **Add New User**, type a user name and a strong password and click **Create User**.
3. Under **Add User To Database**, choose the user and the database, click **Add**, tick **ALL PRIVILEGES** and click **Make Changes**.

You should see the database and the user listed. cPanel puts your account name and an underscore in front of both (for example `account_akrogon`). Write down the **full** names and the password. Use this database for Akrogon only.
cPanel calls MariaDB and MySQL both "MySQL". Akrogon needs MariaDB 10.11 or newer, or MySQL 8.4 or newer. If setup later says the database is too old, ask your host for a newer one.

**6. Make a mailbox for Akrogon.**
Open **Email Accounts** and click **Create**. Make an address such as `akrogon@your-lodge.org` with a strong password. Then click **Connect Devices** next to it and find **Mail Client Manual Settings**. Write down the **Outgoing Server** and its port from **Secure SSL/TLS Settings** (usually 465).
You should see the account listed, and the server name and port on the settings page. Akrogon sends each sign-in code from this address.

**7. Create the Node.js app.**
Open **Setup Node.js App** and click **Create Application**. Choose:

- **Node.js version:** the newest offered of 26, 24 or 22 (22.17 or newer).
- **Application mode:** Production.
- **Application root:** `akrogon`
- **Application URL:** your lodge's web address.
- **Application startup file:** `app.js`

Click **Create**. **Do not click "Run NPM Install".** The release already holds everything it needs.
You should see the application in the list, started. If it complains about the version, choose a newer one and click **Save**.

## Part 2: the setup screens

**8. Open the website.**
Be patient: a website that nobody has used for a while can need **up to a minute** to wake up. Type your web address into a browser.
You should see "This website is not set up yet", with a link **set up Akrogon**. If you see an error page or nothing after two minutes, reload once. If that fails too, see [If something goes wrong](#if-something-goes-wrong).

**9. Click "set up Akrogon".**
You should see "Enter the setup code". If the page says it is not found, setup is not open: see [If something goes wrong](#if-something-goes-wrong).

**10. Find the setup code.**
In cPanel **File Manager**, open `akrogon`, then `shared`. Right-click **`setup-code.txt`** and choose **View**. The file holds one line of 32 characters, made only of the numbers 0 to 9 and the letters a to f. Select the whole line and copy it.
Akrogon makes this file when you first open the setup page. If it is not there, reload the setup page, then click **Reload** in File Manager.

**11. Paste the code.**
Paste it into the box **Setup code** and click **Continue**.
You should see "Step 1 of 6: check this website". If it says the code is not right, copy the whole line again, with nothing before or after it.

**12. Step 1 of 6, the checks.**
Read the list. Each line says **passed** or **needs attention**, and what to do. Fix anything that needs attention in cPanel, then reload the page. Click **Next: the web address**.
If it says Node.js is too old, change the version in **Setup Node.js App**, click **Save**, and reload.

**13. Step 2 of 6, the web address.**
Check that the address shown is the one in your browser's address bar. Click **This is the right address**.
If the page says Akrogon cannot be sure of the address, open the page again using your lodge's own address, for example `https://www.your-lodge.org/setup`. The address must not be `localhost` or a number.

**14. Step 3 of 6, the database.**
Choose **MariaDB or MySQL**. Leave **Database server** as `localhost` and **Port** empty, unless your host told you otherwise. Type the full **Database name**, the full **Database user** and the **Password of that user** from step 5. Click **Try the database and save**.
It can take a few seconds. You should see "Done. Continue". If an error appears, it says which box to check. The password is saved only in a private file on your account and is never shown again.

**15. Step 4 of 6, the tables.**
Click **Make the tables**. This takes up to a minute. Do not close the page.
You should see "Done. Continue". If it says the database already holds a table that Akrogon needs, make a new, empty database (step 5) and begin again from step 14. If it says the tables could not be made and to open the maintenance page, see [update-and-backup.md](update-and-backup.md#when-the-maintenance-page-appears).

**16. Step 5 of 6, email.**
Type the **Outgoing mail server** and **Port** (step 6), the **User name** (the full email address of the mailbox) and its **Password**. Type the address that messages come from, and an address you can read to send the test message to. Click **Send a test message and save**.
It can take up to a minute. You should see "Done. Continue", and the test message should arrive. Akrogon keeps nothing until the test works. You can choose **Skip this for now**, but then no sign-in code can be emailed, and you will need the [recovery file](sign-in-help.md#the-recovery-file-step-by-step).

**17. Step 6 of 6, the Administrator.**
The Administrator looks after Akrogon itself: backups, updates and settings. Type your own email address in **Email address** and click **Send me a code**. Open the email "Your Akrogon sign-in code" and copy the 8 digits. Paste them into **Code from the email** and click **Sign in**.
You should see "You are signed in as" and your address. If no email arrives, see [Sign-in help](sign-in-help.md).

**18. Make yourself the Administrator.**
Click **Make (your address) the Administrator**. Do this only if the address is yours. It is written in the history. You must have signed in within the last 15 minutes: if the page asks you to sign in again, sign out, ask for a new code and try again.
You should see the page **Lodge settings**. Setup is now closed for good and the setup code is deleted.

## Part 3: after setup

**19. Fill in the lodge's details.**
On **Lodge settings**, fill in the name, number, jurisdiction, currency, the month and day the financial year starts, time zone, date format and language, and click **Save the settings**.
You should see a message that the settings were saved.

**20. Set up the scheduled task.**
Akrogon sends queued messages and checks for updates only when something calls it. On **Lodge settings**, under **Scheduled work**, you will see a line starting `curl`, and, shown only to the Administrator, a line starting `x-akrogon-tick:`.

1. In **File Manager**, open `akrogon/shared`. Click **+ File**, call it `tick-header`, and click **Create New File**.
2. Right-click `tick-header`, choose **Edit**, paste the `x-akrogon-tick:` line (that one line, nothing else) and click **Save Changes**.
3. Right-click `tick-header`, choose **Change Permissions**, and set `600`.
4. Open **Cron Jobs**. Add a job that runs every 15 minutes (minute `*/15`, every other box `*`). Paste the `curl` line into **Command**. Click **Add New Cron Job**.

Reload **Lodge settings** about 15 minutes later. You should see "The last scheduled call arrived on" and a date. If it says none has arrived, check the file name, its one line and its permissions.

**21. Make a first backup.**
Follow [Update and backup](update-and-backup.md#making-a-backup), so that a copy exists from the start.

## If something goes wrong

- **A blank page, an error page, or nothing for more than two minutes.** In **Setup Node.js App**, click **Restart**, wait a minute and try again. If it still fails, the error log in cPanel (**Errors**) may say why.
- **The page says "not found" at `/setup`.** Setup is closed for good (somebody has already become the Administrator), or the database and its records disagree. To begin again on purpose, see [Sign-in help](sign-in-help.md#starting-setup-again-on-purpose).
- **You see the page "Akrogon pilot".** That is the old test version. It has no setup screens.
- **The site shows a maintenance page.** See [what to do when the maintenance page appears](update-and-backup.md#when-the-maintenance-page-appears).

Questions: support@akrogon.org. Never send passwords or codes.

## Related

- [Update and backup](update-and-backup.md)
- [Sign-in help](sign-in-help.md)
- [Docker route](../docker.md)
- [Deployment strategy](../deployment-strategy.md#installation): how setup works, for developers
