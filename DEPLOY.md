# Deploying the CCF Kawit MoveMent site

This takes about 30 minutes the first time. You do **Part A** once (the Google Sheet back end) and then **Part B** (put the website online).

> **Timing for the PotBless party:** RSVPs close Friday Dec 18 at 11:59 PM and the party is Saturday Dec 19. The RSVP link has to be live **and tested on a phone** before you share it, so do Parts A and B first. The door flow ("I Pre-registered") needs the passcode and leader PIN set, so do those the day before at the latest.

**What you are deploying**

| Piece | Where it lives | Cost |
|---|---|---|
| Back end (Sheet + `Code.gs`) | Your Google account | Free |
| Website (`dist/` folder) | Vercel, Netlify or Cloudflare Pages | Free |

Nothing secret is ever published on the website. The event passcode and the leader PIN live only in the Google Sheet's private Script Properties. The website only contains the public URL of your back end.

---

## Part A. The Google Sheet back end

1. Create a new Google Sheet, e.g. *CCF Kawit MoveMent Attendance*. If you already have a members list, put it on a tab named **Members**.
2. **Extensions → Apps Script.** Delete the sample code, paste **all** of `Code.gs`, and click Save.
3. Choose the function **`setupSheets`** and click **Run**. Approve the permissions (Google will warn the app is unverified. That is normal for your own script. Choose *Advanced → Go to project*).
   - This creates the tabs **Members, First Timers, Program, Events, RSVPs, Raffle Draws** and seeds the PotBless event. It never deletes data and is safe to run again.
4. **Set the leader PIN.** Reload the Sheet. A **MoveMent Admin** menu appears. Choose **Set leader PIN** (at least 6 characters). Write it down somewhere safe. Until you do this, the site refuses all check-ins.
5. **Deploy → New deployment → Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.
6. **Test the back end on its own.** Paste the URL into a browser. You should see `{"ok":true,"service":"CCF Kawit MoveMent attendance API"}`.

> **Every time you change `Code.gs` later:** Deploy → **Manage deployments** → pencil icon → Version: **New version** → Deploy. Saving alone does nothing. The URL stays the same.

> **Importing your old member list?** See *Moving your old attendance spreadsheet into Members* in `README.md`. Deploy the new `Code.gs` **and** rebuild and re-upload the site first, so the "Update my details" card works for the imported people.

---

## Part B. Put the website online

### Step 1. Build the production copy

You need [Node.js](https://nodejs.org) (version 16 or newer). Nothing else to install.

```bash
cd ccf-movement-attendance
node tools/build.js --api-url=https://script.google.com/macros/s/YOUR_ID/exec
```

(or paste the URL into `API_URL` in `config.js` and run just `node tools/build.js`).

It creates a **`dist/`** folder. The build:

- **refuses to run** if the URL is missing or is not an Apps Script `/exec` URL, so you can never publish a site that is not connected;
- **leaves out** `Code.gs`, the README and `tools/`;
- checks the pages contain nothing that the security policy would block;
- writes the security headers for all three hosts into `dist/`.

**Upload the contents of `dist/`, not the project folder.**

### Step 2. Choose one host

All three are free, serve HTTPS automatically with a certificate they renew for you, and read the security headers the build already wrote.

#### Option 1: Vercel (drag and drop, no account linking)

1. Create a free account at vercel.com.
2. Install the CLI once: `npm i -g vercel`
3. Deploy:
   ```bash
   cd dist
   vercel --prod
   ```
   Answer the prompts: *Set up and deploy* → Yes; *Link to existing project* → No; give it a name like `ccf-movement`; *directory* → `./`; accept the defaults.
4. It prints your address, e.g. `https://ccf-movement.vercel.app`.
5. To update later: rebuild, then run `vercel --prod` inside `dist/` again.

> Check Vercel's current terms for the free (Hobby) plan before relying on it. If in doubt, use Netlify or Cloudflare Pages.

#### Option 2: Netlify (easiest. Drag and drop in the browser)

1. Sign up at netlify.com.
2. **Add new site → Deploy manually**, then drag the **`dist`** folder onto the page.
3. You get an address like `https://random-name.netlify.app`. Rename it under *Site configuration → Change site name*.
4. To update: *Deploys → drag the new `dist` folder onto the page*.

#### Option 3: Cloudflare Pages

1. Sign up at cloudflare.com → **Workers & Pages → Create → Pages → Upload assets**.
2. Name the project, upload the contents of `dist/`, and deploy.
3. Your address is `https://your-name.pages.dev`.

**Which one?** Netlify's drag and drop is the least work. Vercel is nicest if you like a command line. Any of the three is fine.

### Step 3. Check the live site (10 minutes, do not skip)

Open the live address **on your phone, on mobile data, not on your home Wi-Fi.**

| Check | What you should see |
|---|---|
| Home page loads over `https://` with the padlock | Passcode screen |
| Enter the event passcode (Leader Hub → shows it) | Home screen opens |
| `/rsvp.html` | The RSVP form (or "RSVP is closed" after the deadline) |
| Submit a test RSVP with your own number | Success screen, and a new row appears on the **RSVPs** tab |
| Register a test person, then check in someone | Rows appear in **Members** and **First Timers** |
| Leader access → PIN | Dashboard, RSVP tab and Raffle tab all open |
| Raffle → Spin → Save to Sheet | A row appears on **Raffle Draws** |
| Turn on airplane mode → check someone in | "Saved, will send when online". Turn it off and it sends |

Then **delete your test rows** from the Sheet (keep the header row).

### Step 4. Test security yourself (2 minutes)

- Go to <https://securityheaders.com> and enter your address. It lists which headers it found. You should see Content-Security-Policy, Strict-Transport-Security, X-Frame-Options, X-Content-Type-Options, Referrer-Policy and Permissions-Policy all present. (The grade itself is not guaranteed.)
- Open `https://YOUR-SITE/Code.gs` and `/README.md`. Each should say **404 Not Found**.

### Step 5. Share the links

- Check-in desk (volunteers): `https://YOUR-SITE/`. Kiosk tablet: `https://YOUR-SITE/?kiosk=1`
- Guests' RSVP link: `https://YOUR-SITE/rsvp.html` (or Leader Hub → RSVP → **Copy RSVP link**)
- Make a QR code of the RSVP link for posters and group chats.

---

## Custom domain (optional, free to connect)

If you own a domain, add it in the host's dashboard (Vercel: *Settings → Domains*; Netlify: *Domain management*; Cloudflare: *Custom domains*) and follow the DNS steps shown. The host issues HTTPS for it automatically. Then run Step 3 again.

---

## What the security settings do (plain language)

The `dist/` folder includes headers that tell the browser:

- **Only run code and load fonts/images from this site**, and only talk to Google's Apps Script address. A malicious script or image injected somewhere cannot run or phone home.
- **Never show this site inside another website's frame** (stops "clickjacking").
- **Always use HTTPS.**
- **Do not send the page address to other sites**, and **do not let search engines list the site** (`noindex` and `robots.txt`), because it is for your church, not the public internet.
- Camera and microphone are off. Fullscreen is allowed for the raffle's TV mode.

What protects the data itself:

- The **event passcode** gates check-in. Wrong guesses are rate-limited by the server.
- The **leader PIN** gates the Leader Hub, locks out for 10 minutes after 5 wrong tries, and is stored only as a salted hash.
- The **RSVP page is public on purpose**, but it can only add an RSVP and read totals. It cannot list or search anyone.
- Phone numbers are masked on screen, every cell written to the Sheet is protected against spreadsheet-formula tricks, and the RSVP deadline is checked by the server's clock, not the visitor's phone.

**Honest limits:**

- Anyone who has the event passcode can see names (but not full phone numbers) when searching. Change the passcode between events (Leader Hub → Dashboard).
- The Google Sheet itself holds personal data. Share it only with the core team (Share → *Restricted*).
- The passcode and PIN are only as strong as the people who keep them private.

---

## Before the event: the 5-minute checklist

- [ ] Event passcode and leader PIN written down for the registration desk lead
- [ ] RSVP link live and tested on a phone using mobile data
- [ ] Event settings correct in Leader Hub → RSVP → *Event settings* (date, deadline, categories)
- [ ] A spare phone or tablet signed in as a backup check-in device
- [ ] Printed attendance sheet as a last-resort backup (Leader Hub → Attendance → Print)
- [ ] The Sheet is shared only with people who should see it

## If something goes wrong

| Symptom | Likely cause and fix |
|---|---|
| "Could not reach the server" everywhere | `API_URL` is wrong or the deployment is not set to *Anyone*. Re-check Part A step 5 |
| New features missing after you edited `Code.gs` | You saved but did not deploy a **new version** |
| "Run setupSheets() first" | Run `setupSheets` once in the Apps Script editor |
| The gate says "Not connected" | `API_URL` was empty. Rebuild with `--api-url=...` and upload `dist/` again |
| Check-in says "not set up yet" | The leader PIN has not been set (Part A step 4) |
| Phone numbers show with a missing leading zero in the Sheet | Format that column as **Plain text** (Format → Number → Plain text). The site handles both |
| Locked out after wrong PIN | Wait 10 minutes |
