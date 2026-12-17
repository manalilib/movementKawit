# CCF Kawit MoveMent – Registration & Attendance

A responsive website (phone, tablet, laptop, church-entrance kiosk) that uses a **Google Sheet as the database**.

- **New here** registers once and gets a unique Member ID (`CCFK-0001`, `CCFK-0002`, …).
- **Returning** searches by name, full mobile number, or Member ID and taps their name to check in. The time is written into that day's date column.
- People with the **same name** are told apart by Member ID, age, life stage, and a masked mobile number (e.g. `09*****4567`).
- **Mobile number is required** for first timers (for follow-up and event announcements). It is saved in a consistent format (`09171234567`) whether the person types `0917 123 4567` or `+63 917 123 4567`.
- If a new registrant looks like an existing record, the site asks "Is this you?" before creating a duplicate.
- Tapping a name opens a **confirm sheet** ("Check in as ...") so nobody checks in the wrong person by accident. For 10 seconds after a check-in there is an **Undo** button.
- New members get a **MoveMent Pass**: a card with a QR code of their Member ID, which they can **save as an image** or **share**. The QR encoder is built in (`qr.js`), so there is no external library or request.
- The home screen shows a live **"checked in today"** count and the last five check-ins.
- **Works with a weak connection:** if a check-in or registration cannot be sent, it is saved on that device and sent automatically when the connection returns. A banner shows what is waiting. Retries carry a request ID, so nobody is checked in or registered twice.

## Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css`, `app.js` | The website & Leader Hub |
| `rsvp.html`, `rsvp.js` | The public **event RSVP** page (separate from check-in) |
| `rsvp-hub.js` | The Leader Hub **RSVP** tab, plus the arrivals card on the dashboard |
| `wheel.js` | The Leader Hub **Raffle** tab (Wheel of Names) |
| `theme.js` | The shared Christmas theme (used by both pages; delete in January) |
| `qr.js` | Small QR-code encoder used for the MoveMent Pass (no dependencies) |
| `config.js` | **Edit this:** API URL, life stage options, kiosk timer |
| `Code.gs` | Google Apps Script back end with Program sync & attendance tracker |
| `assets/` | CCF and MoveMent logos, and the self-hosted Montserrat fonts (`assets/fonts/`) |
| `DEPLOY.md` | **Step-by-step deployment guide** (Google Sheet back end, then Vercel / Netlify / Cloudflare Pages) |
| `tools/build.js` | Builds the `dist/` folder you upload. It refuses to build without a valid Apps Script URL and leaves out `Code.gs` and this README |
| `robots.txt` | Asks search engines not to index the site |

**Deploying:** see `DEPLOY.md`. Upload the `dist/` folder, not the project folder.

## There is no demo mode

The site only works when it is connected to your Google Sheet. If `API_URL` in `config.js` is empty, the gate shows "Not connected" and the RSVP page says it is not connected. Set up the back end first (next section), then build with your URL (see `DEPLOY.md`).

Both pages carry `noindex`, so they stay out of search results. The passcode and leader PIN are set in Apps Script (see below). Nothing secret is in the website files.

## Connect it to Google Sheets (about 10 minutes)

1. Create a new Google Sheet. Name it e.g. *CCF Kawit MoveMent Attendance*.
   - If you already have your existing attendees list, put it in a tab called **Members**. Use your column headers: `Full name, Age, Life Stage, Home Address, Contact Number, Part of a DGroup?, Date placed in D-Group, Are you a DGroup Leader?, Dgroup Leader` and the date columns such as `29-AUG-2026`.
2. In the Sheet: **Extensions → Apps Script**. Delete the sample code and paste all of `Code.gs`. Save.
3. Select the function **`setupSheets`** and click **Run**. Approve the permissions.
   - It creates the **Members** and **First Timers** tabs and headers if missing. It **never deletes data**.
   - It gives a Member ID to every existing row that has a name but no ID.
4. **Set the leader PIN.** Reload the Sheet tab. A **MoveMent Admin** menu appears. Choose **Set leader PIN** and enter a PIN of at least 6 characters. A first event passcode is generated and shown to you.
   - Until you do this, the website refuses all check-ins ("not set up yet").
5. **Deploy → New deployment → Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click Deploy and copy the **Web app URL** (ends with `/exec`).
6. Open `config.js` and paste the URL into `API_URL`.
7. Host the folder on GitHub Pages, Netlify, or any static host. For kiosk use, open `https://your-site/?kiosk=1`.

> After changing `Code.gs` later, use **Deploy → Manage deployments → Edit → New version** or the site keeps running the old code. **This version adds actions** (`undoCheckIn`, `todayStats`, `leaderCheckIn`, `leaderUndoCheckIn`) and a request-ID check, so you must **deploy a new version** or undo, the live count, row check-in and offline retry will not work.

## Event RSVP (pre-registration)

A separate page, `rsvp.html`, lets invited people say they are coming. **Check-in is untouched, and walk-ins are always welcome.**
Share the link: `https://YOUR-SITE/rsvp.html` (the Leader Hub RSVP tab has a **Copy RSVP link** button).

**Deploy steps (do these before you share the link):**
1. In the Apps Script editor, paste the new `Code.gs`, then **Run `setupSheets`** once. This is additive: it creates two new tabs, **Events** and **RSVPs**, and seeds the first event (`potbless-2026-12-19`, Saturday Dec 19, 2026, RSVP deadline **Friday Dec 18, 11:59 PM Manila time**, food categories Main/Side/Dessert/Drinks/Other, buffer 15%). Members and First Timers are not touched.
2. **Deploy → Manage deployments → Edit → deploy a NEW VERSION of `Code.gs`.** Without this the site keeps running the old code and the RSVP page will say it cannot load.
3. Upload `rsvp.html`, `rsvp.js`, `rsvp-hub.js`, `wheel.js`, `theme.js` and the updated `index.html`, `app.js`, `styles.css` to your site.

> `setupSheets` now also creates a **Raffle Draws** tab. If you ran it for the RSVP release already, **run it once more**: it only adds what is missing.

**How it behaves**
- The **deadline is checked on the server** (Asia/Manila), never by the visitor's phone clock. After it, or when the optional people cap is reached, the page says *"RSVP is closed. Walk-ins are welcome!"* (not an error).
- Two **public** API actions exist, `rsvpInfo` and `rsvpSubmit`, and no passcode is needed. `rsvpInfo` returns only the event title/date, open or closed, and "covered X of Y" per food category. `rsvpSubmit` writes one RSVP. **There is no public list or search of RSVPs.** Everything else (list, edit, settings) needs the leader PIN.
- The form asks for name, mobile, number of adults and kids, and optionally a food category and dish and an allergy note, with a Data Privacy Act consent box. It collects **counts only**, never the names or ages of other guests.
- The same mobile number submitting again **updates** its RSVP; nothing existing is ever shown back. A device remembers its own last RSVP so a person can change it easily.
- Abuse protection: a hidden honeypot field, a minimum fill time, a site-wide and per-phone rate limit, a hard cap of 800 RSVP rows, length limits, a formula-injection guard on every cell, and a request ID so a retry never creates a duplicate.

**Leader Hub → RSVP tab** (PIN protected): people expected and **Plan for N** (expected plus the buffer %, rounded up), kids count, food sign-ups vs targets with gaps highlighted, a leaders-only allergy list, a searchable RSVP list (accent-insensitive, `/` to focus), cancel / restore / delete, add an RSVP by hand (ignores the deadline), CSV export, print, **Event settings** (title, date, deadline, cap, buffer, categories, active) and **Duplicate this event** for the next one. Only one event takes RSVPs at a time.

### On the day of the event (door flow)

- **If someone RSVP'd and just checks in the normal way** ("I've been here before" or "I'm new here"), nothing changes for them. If their Member ID or mobile number matches an RSVP **and the event date is today (Manila time)**, that RSVP is marked **arrived** automatically, with the headcount defaulting to adults + kids as they signed up.
- **"I Pre-registered"** is a third button on the home screen. **It only appears on the day of an event that took RSVPs**, so on any other day the home screen looks exactly as before. The guest types the mobile number they used, sees a short summary (first name only), and confirms **how many came with them today**. Members are checked in with that headcount. An RSVP'd person who is not in the Members tab yet goes straight into the normal registration form with their number filled in.
- A number with no RSVP gets a friendly message and a way back to the normal flow. Nobody is ever turned away.
- Undo (by the guest or a leader) also un-marks the RSVP arrival. A cancelled RSVP is never marked.
- The RSVP link is best-effort: if the RSVPs tab is missing or fails, check-in still works exactly as before.

**What this changes in existing actions (deploy a NEW VERSION of `Code.gs`):** `checkIn`, `registerMember`, `undoCheckIn`, `leaderCheckIn` and `leaderUndoCheckIn` now also update the RSVPs tab when the event is today, and `checkIn` / `registerMember` optionally accept `groupSize` (1 to 40). Their replies, and the Members and First Timers tabs, are unchanged. One new passcode-protected action, `rsvpLookup`, powers "I Pre-registered": it needs an exact mobile match and returns first name plus last initial, the RSVP counts and whether they are already counted. It cannot be used to list or browse RSVPs.

**Leader Hub, on and after the event day:**
- The **Dashboard** shows an *"N of M RSVPs arrived"* card with a "Who hasn't arrived?" shortcut. It is hidden on every other day.
- The **RSVP tab** gets an *Arrivals* card and two filters: **Arrived** and **Not arrived** (renamed **No-shows** the day after). Both print and export to CSV.


## Raffle wheel (Leader Hub → Raffle)

A Wheel-of-Names style draw that only leaders can open (it sits behind the leader PIN like every other Hub tab). It is reusable for any event.

- **Who is in the draw** (the count is always shown before you spin, and "See everyone in the draw" lists the names):
  - people **checked in today**,
  - **extra adults** who came with an RSVP, shown as *"Guest of Maria S. (1)"* (on by default),
  - **kids** who came with an RSVP (off by default),
  - names you **type in** (one per line), and a **Leave out** list (e.g. the core team). Matching ignores capitals, accents and spacing.
- **One entry per person.** A member who is also an RSVP host, or whose name is typed again, appears once. Guests come only from people who actually arrived, using the headcount counted at the door, not the RSVP numbers.
- **A winner can't win again** (on by default). **Winner not here? Redraw** strikes the absent winner through, removes them from the pool and draws again.
- **Fair:** the winner is picked first, using the browser's cryptographic random generator with rejection sampling (no modulo bias), and the spin only reveals that result. The wheel lands on the chosen slice.
- Up to **40 names** show as a wheel; above that a **name reel** is used because 40+ slices cannot be read. An optional prize is shown with each winner.
- **TV mode** fills the screen with large text for a projector (Esc leaves it). **Sound** is off by default. With **reduced motion** turned on in the device settings, the result appears instantly with no spinning. The winner is announced to screen readers.
- Winners are kept on that device, per event, so a refresh does not lose them. **CSV** exports them, and **Save to Sheet** appends them to the **Raffle Draws** tab (Timestamp, Event Key, Draw #, Prize, Winner, Pool Size, Redraw) through the PIN-protected `leaderLogDraws` action. Saving is optional. **Start a new raffle** (two taps) clears the list.

## How the Sheet is organised

**Members** (one row per person)
`Member ID | Full Name | Age | Life Stage | Home Address | Contact Number | Part of a DGroup? | Date placed in D-Group | Are you a DGroup Leader? | DGroup Leader | Church Affiliations | How Did You Hear About Movement | Who Invited You | Date Registered | 29-AUG-2026 | 19-SEP-2026 | …`

- A **new date column is added automatically** on the first check-in of each day (format `DD-MMM-YYYY`). You do not need to pre-create event dates.
- The cell stores the **check-in time** (e.g. `09:42 AM`). Blank means absent.
- Headers are matched by name, so you can reorder columns. The DGroup columns are for your team to fill in manually. New first-timers must also answer a DGroup question at registration (below), which fills `Part of a DGroup?`, `DGroup Leader` and the new `Wants to Join a DGroup?` column.

**First Timers** is a log of everyone who registered for the first time (with mobile number, how they heard about MoveMent and who invited them). It has a **Follow-up Status** dropdown (To contact, Contacted, No answer, Invited to D-Group, Joined D-Group) and a **Follow-up Notes** column for your team.

**DGroup question (first-time registration, required):** *Are you part of a DGroup?* **Yes** asks for the DGroup leader's name. **Not yet** asks whether they would like to join one so the team can reach out. The answers are saved to both Members and First Timers (`Part of a DGroup?`, `DGroup Leader`, `Wants to Join a DGroup?`). The two new columns are appended to the right of existing ones when the next person registers, or when you run `setupSheets`. The form will not submit until it is answered (and the leader's name or the join choice is filled in). The server itself still accepts a registration without it, so older queued registrations and other callers keep working; those rows just have the columns blank.

**Events, RSVPs and Raffle Draws** are additive tabs created by `setupSheets` for the RSVP and raffle features. See the sections above.

**Event blasts:** the `Contact Number` column in **Members** is stored as clean `09XXXXXXXXX` text, so you can copy it straight into your SMS/Messenger broadcast tool. Only message people who agreed to it. The registration consent line covers this for new sign-ups. Older records you imported may not have given that consent.

### Moving your old attendance spreadsheet into Members (one time)

1. In the Google Sheet, add a tab named **Import**. Open your old Excel file, copy the member sheet **with its header row**, and paste it into **Import** at cell A1.
2. Reload the Sheet and choose **MoveMent Admin → Import members: preview (adds nobody)**. It shows counts only. Check them. Nothing is written.
3. Name a restore point: **File → Version history → Name current version**.
4. Choose **MoveMent Admin → Import members: add them to Members**, then confirm.

What it does:
- Columns are matched by header name (`Full name`, `Age`, `Life Stage`, `Home Address`, `Contact Number`, `Part of a DGroup?`, `Date placed in D-Group`, `Are you a DGroup Leader?`, `Dgroup Leader`). A **Full name** column is required. Rows with no name are skipped.
- **Existing members are never edited or deleted.** Anyone whose name is already in **Members** (in any word order or capitalisation), or repeated in **Import**, is skipped. Running it twice adds nobody the second time. A mobile number shared by two people (couples, families) is **not** treated as a duplicate.
- Mobile numbers that Excel stored as numbers (and so lost their leading 0) are repaired to `09XXXXXXXXX`. Invalid numbers are left blank. If a cell holds two numbers, the first is used.
- `married` becomes `Married`, `YES`/`yes` become `Yes`, `NO` becomes `No`. Other free text (for example `nextgen`) is kept exactly as written. Ages must be whole numbers from 1 to 120, otherwise blank.
- Old date columns such as `29-AUG-2026` become attendance columns. A `TRUE` cell becomes `Present` (the old file had no times). A date column with no `TRUE` in it is **not** created, because an empty column would count as a missed event for everyone.
- New members get Member IDs continuing from the highest one in **Members**, and `Date Registered` reads `Imported <date and time>`. Imported members have no MoveMent Pass yet, so they check in by searching their name.
- Nothing is guessed. Anything missing stays blank, and the member is asked for it at their next check-in (below).

### "Update my details" after check-in

When someone checks in online and their record has gaps, the done screen shows a short **Update my details** card. It only asks for what is missing among: age, life stage, address, mobile number, the DGroup answer, the DGroup leader's name (when they answered Yes and are not themselves a leader) and "would you like to join one" (when they answered No). **Not now** skips it.

- It only fills blanks. It never changes a value that is already on file, so it cannot be used to edit someone's record.
- It needs the passcode and a short-lived code (15 minutes, one member) that the check-in itself hands back.
- An answer such as `nextgen` in `Part of a DGroup?` counts as answered and is left alone.
- Offline (queued) check-ins do not show the card. The person is asked at their next online check-in.
- Newly registered people are never asked, because the registration form already requires these details.

## Customising

- **Colours:** top of `styles.css` (`--primary`, etc.). The teal comes from the CCF logo.
- **Life stage options / "heard about" suggestions:** `config.js`.
- **Time zone:** `TZ` at the top of `Code.gs` (default `Asia/Manila`).
- **Member ID prefix:** `ID_PREFIX` in `Code.gs`.

## Leader Hub & Program Planner

Core leaders have access to a dedicated **Leader Hub** by tapping **Leader access** in the footer and entering the master **leader PIN** (the one you set in Apps Script):

### 1. Dashboard & Security
- **Live Event Metrics:** View total registered members, today's checked-in attendees, and first-timers count. **Tap any of the three cards to open the printable attendance sheet** already filtered to that group.
- **Today at a glance:** a large "checked in today" number, a ring showing the percentage of registered members present, and a line comparing today with the last event (up or down, by how many).
- **Cards:** Registered, First-timers and **Follow-up** (people to contact or regulars who missed 3 or more events). Each opens the matching sheet.
- **Attendance trend:** a bar chart of the last 8 event dates (today highlighted) with an average line, a "+N vs last" chip and the best turnout.
- **Active Passcode Card:** a compact card with 1-click **Copy** for the check-in team.
- **Passcode Controls:** Generate a random 6-digit code (**Random**) or type a custom one. Updating signs everyone else out until they enter the new code.
- **PIN Security:** Change the master leader PIN anytime.

### 2. Live Attendance Sheet (printable)
- **Real time:** the sheet refreshes by itself (every 6 seconds on this tab, slowing to 30 seconds when nothing is changing, and pausing while the browser tab is hidden). New check-ins appear with their time and a brief highlight. A green "Live" indicator shows the connection state.
- **Filters & search:** Registered, Checked in, Not yet, First-timers, **Follow-up**, **Wants a DGroup** (first-timers who asked to join one and are not yet marked *Joined D-Group*), plus a name / Member ID search box.
  - The search matches **anywhere** in a name, ignores capitals and accents (`jose` finds `José`), accepts words in any order, and highlights what matched.
  - It shows "X of Y people match" for the current filter, has a clear button, and **/** jumps to it (**Esc** clears it).
  - The search is applied to **CSV export and printing** too.
- **Follow-up list:** first-timers still marked *To contact* or *No answer*, and regulars who have missed 3 or more events in a row. Those regulars show a "Missed N" tag.
- **Visits** column: how many event dates each person has attended.
- **Check in / Undo per row:** a leader can check someone in (or undo it) straight from the sheet, for example when someone forgot their phone.
- **CSV:** downloads exactly the filtered view as a spreadsheet file.
- **Print / Save PDF:** prints exactly what is on screen (the current filter and search) as a paper sheet with a ☐ / ✔ column. The Action column and buttons are left out of the print.
- Mobile numbers are masked (`09*****4567`). The roster is only served to someone who unlocked the Leader Hub with the PIN.
- After updating `Code.gs`, deploy a **new version** so the `leaderGetRoster`, `leaderCheckIn` and `leaderUndoCheckIn` actions are available.

### 3. Program Details Form (Variables)
Structured directly after the **CCF MoveMenT Men's Gathering Programme Template**:
- **Programme type:** **Standard** (the usual Men's Gathering), **Christmas Party** or **Custom** (see below). Christmas Party uses a **fixed 16-row run-through** (7:45 AM huddle to 12:00 PM cleanup). Times and activities cannot be edited in the form. You only type who is in charge of each row, and an empty box shows the team name (for example "Games Team") or TBA. The Message row uses the Message Speaker from the form, and "Hosts" come from Host 1 and Host 2. The Rundown tab, print sheet, copied chat text and the Google Sheet "Program" tab all use the same rows. To go back to normal after the party, set the type to Standard (the names you typed are kept in case you flip back). Programmes saved before this option existed load as Standard. To change the Christmas times or activities themselves, edit `XMAS_ROWS` in `app.js` and `XMAS_ROWS_` in `Code.gs` (keep the two the same).
- **Event Information:** Event Date, Venue, Topic / Theme.
- **Custom programme (freestyle):** choose **Custom** as the Programme type to set every row yourself: **Time, Activity, Person in charge and Members / details**. Each row has **Up / Down** buttons to reorder, **+ Below** to insert, and **Remove** (with Undo). Use **Start from the Standard schedule** or **Start from the Christmas schedule** to copy those rows in and then change anything. Up to 40 rows; the form shows how much of the saved-programme space you are using, and refuses to save if it is over. Rows that are completely empty are skipped in the rundown and the Google Sheet tab. Hosts, speaker, date, venue and topic still apply. Change the flow on the day, press **Save Programme**, and the printed rundown, the copied text rundown and the Program tab all follow the new order.
- **Hosts & Speaker:** Host 1, Host 2, Message Speaker.
- **Music Ministry (EXALT MOVEMENT):** Worship Lead, Praise & Worship Lead, 5 Singers, Band (Drums, Bass, Guitar, Keys, Aux).
- **Live Production Team:** Production Lead, Media/Slides, Mixer/Sound, Stage Lights.
- **Activity In-Charge & Volunteer Assignments:** Volunteer Huddle & Devotion, Logistics Prep, Registration, Ushering, Opening Prayer, Pre-Fellowship Guide Questions & Members, Ice Breakers / Games & Food Prep, Breakout Group Facilitators, Post-Fellowship Meeting.
- **Template Toolbars:** **Load Template** pre-fills MoveMenT defaults, **Clear** resets the form (after a confirmation, with an Undo), and **Save Programme** syncs to Script Properties and writes the formatted sheet tab in Google Sheets.
- **Draft autosave:** while you type, a draft is kept on your device and an "Unsaved changes" note is shown. The browser warns you before you close the tab with unsaved changes, and the draft is restored the next time you unlock the Leader Hub. Saving clears it.

### 4. Live Rundown & Print Sheet
- **Live Auto-Updating Schedule:** Real-time table showing Times, Activities, In-Charge, and Members/Details.
- **Print / Export PDF:** Specially styled print view that fits standard A4 portrait pages cleanly (hides browser UI and navbars automatically).
- **Copy Text Rundown:** 1-click copy of the same schedule as the table (they share one source, so they cannot drift apart), formatted to paste into Messenger, Viber, WhatsApp, or Telegram.

## Who can see the Google Sheet

The website does not need anyone to have access to the Sheet, because the script runs as you. So share the Sheet only with your core members:

1. **Share** → General access **Restricted**. Never "Anyone with the link".
2. Add core members by Google account email. Use **Viewer** by default and **Editor** only for people who update D-Group info or follow-up status.
3. In the Share settings gear, turn off "Editors can change permissions and share" and the download/print/copy option for viewers and commenters.
4. Ask everyone with access to turn on 2-step verification on their Google account.
5. Remove people from the list when they leave the core team. **Editors can also open the script and its Script Properties**, so give Editor access only to people you trust with the passcode and PIN.

## Privacy notes

- Keep the Google Sheet **private** (see above). Only the Apps Script needs access, and the website never shows full member data.
- Search results show only name, age, life stage, and a masked mobile number (last 4 digits). Searching by phone needs the full number, and name search needs whole word starts of at least 3 letters, so nobody can browse the list by guessing.
- A consent line (Data Privacy Act, RA 10173) is required on registration.
- Anyone with the Web app URL can call it, but every request except the leader login is rejected without the event passcode.
- The passcode keeps casual visitors out. It is not a login system: anyone who is told the passcode can use it. Change it regularly.

## Seasonal theme (a white Christmas)

In **December** (Manila time) the site gets a snowy, Christ-centred look automatically:

- soft snow drifting down the page and the header, with a snow drift along the header's bottom edge
- a small snow-dusted Christmas tree (inline SVG, with a gold star) on each side of the header
- an icy white background in light mode, and a "snow cap" on the dashboard's main card
- a white greeting card on the home and success screens: *Maligayang Pasko* with a Bible verse (Isaiah 9:6 and Luke 2:14). There is no Santa imagery.

It keeps the CCF teal and black, so the MoveMent logo stays readable. Text and buttons still meet AA contrast, the snow stops for people who have "reduce motion" turned on, and none of it prints. It is pure CSS and SVG, so nothing extra is downloaded.

- Force it on for testing: add `?theme=christmas` to the URL. Force it off: `?theme=off`.
- The theme code lives in `theme.js` and is shared by `index.html` and `rsvp.html`. To change the verses, edit the greeting lines in `seasonalTheme()` in `app.js` and in the bottom of `rsvp.js`.
- **Removing it in January (optional):** delete `theme.js` and its `<script>` tags in `index.html` and `rsvp.html`, the block between `SEASONAL THEME: CHRISTMAS` and `END SEASONAL THEME: CHRISTMAS` in `styles.css`, and the `seasonalTheme()` function and call in `app.js`. Nothing else depends on it (the pages work without `theme.js`). If you leave it, it switches itself off on January 1.

## Accessibility & phones

- Designed for one-handed use at 360px wide, with large tap targets and visible keyboard focus.
- Text and buttons meet WCAG AA contrast (the filled teal is a darker `--primary-ink`; the bright logo teal is kept for borders and glows).
- The confirm sheet traps focus, closes with **Esc**, and returns focus to the name you tapped.
- Messages ("toasts") announce themselves to screen readers, have a close button, and can be swiped away.
- Printing hides all on-screen controls.

## Ideas for later

Scanning the pass QR with the desk camera to check in (the QR already contains the Member ID), and D-Group attendance reports.
