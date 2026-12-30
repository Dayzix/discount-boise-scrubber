# Auction Close CSV — Local Playwright Demo

A local Node.js + Playwright tool that opens auction posts, treats each post's first line as its title, picks the latest commenter at or before a cutoff, and writes a daily CSV in Boise time (`America/Boise`, MST/MDT aware).

The demo serves **300 fake auction posts**. The default cutoff is **10:00 p.m. Boise time today**. Every lot appears exactly once in the daily CSV, duplicates are skipped, and `No comments.`, `Couldn’t read.`, and `Needs review.` are kept as separate statuses.

Nothing here logs into Facebook automatically or uses credentials without your action. The Mac app has an optional **Night Mode** toggle that installs a per-user LaunchAgent for a daily 11:05 p.m. run; it is off until you enable it after signing in.

## Mac app — Discount Boise Scrubber

A native SwiftUI app bundle is built and installed at:

```text
/Applications/Discount Boise Scrubber.app
```

An AirDrop-ready zip is at `dist/Discount Boise Scrubber.zip` (~240 MB; app ~517 MB). Rebuild with `./scripts/build-mac-app.sh`.

The app bundles its own Node runtime, app scripts, `node_modules`, and Playwright Chromium, so it is self-contained.

**DMG install + GitHub auto-updates (the warehouse Mac)**

- **AirDrop `dist/Discount Boise Scrubber.dmg`** (Desktop copy:
  `~/Desktop/Discount Boise Scrubber.dmg`, ~243 MB). Open the DMG and drag
  **Discount Boise Scrubber.app** into **Applications**; right-click → **Open**
  the first time (ad-hoc signed). No project folder, Node install or Terminal
  commands are needed on the warehouse Mac.
- On first launch the app copies its bundled live source into
  `~/Library/Application Support/Discount Boise Scrubber/project` and installs
  the `com.discountboise.scrubber.updater` LaunchAgent. Every 3 minutes the
  updater checks the **public GitHub repo**
  [`github.com/Dayzix/discount-boise-scrubber`](https://github.com/Dayzix/discount-boise-scrubber)
  `main` branch, downloads the new source tarball, syntax-checks it, skips
  dependency changes (those need a new DMG) and skips while a nightly run is
  active, then atomically swaps the managed `src/` folder. New scraper, sheet,
  sync, retry and alert logic applies with no human action on the Mac.
- **To push updates:** from this MacBook in the `Facebook Group Scrub` folder,
  commit and `git push origin main`. The warehouse Mac applies `main` within
  about 3 minutes. Swift UI binary changes still require rebuilding the app and
  DMG (`./scripts/build-dmg.sh`); Node fixes do not. Secrets/data are gitignored;
  the repo is source-only.
- **Only one Mac runs the Scrubber:** Night Mode is OFF on the development
  MacBook. On the warehouse Mac: install from the DMG, click **Sign In**, enable
  **Night Mode** (Control Room → Control), and approve **Discount Boise
  Scrubber** once in Admin → Devices. The app auto-registers; there is no
  Connect/sync button. Keep that Mac plugged in, awake and logged in.

**Interface**
- **Night Workshop** is the only thing on the main screen: four small animated bots — **Scout** (find posts), **Reader** (read bids), **Tally** (build sheet) and **Courier** (send to iPhone) — work at their desks with speech bubbles, glowing laptops, drifting bid notes, a progress bar and a small confetti finish. Everything else is tucked away so the app is calm and satisfying to watch.
- A single row of results under the stage shows **Total bids**, **Sold**, **No bids** and **Needs review** from the latest sheet; the main buttons are **Run Auction Night**, **Test 20 Posts** and **Stop Run** while working.
- The gear button opens the **Control Room** with three tabs: **Control** (Actions, Night Mode, iPhone app sync, Sign In, Compare, Reports, Reset Login, validation switch), **Activity** (full live log) and **Assistant** (DeepSeek Brain briefing + Ask DeepSeek chat). Everything from the old Mission Control still exists, just behind the gear.
- **DeepSeek Brain** loads automatically for the date (latest report date if today has none yet) with a plain-English headline, summary, insights, review queue with suggested actions, and next moves. Ask follow-up questions in the built-in **Ask DeepSeek** chat box; answers can use only the local report facts. If DeepSeek fails or the key is missing, the Brain card shows a local fallback briefing and the app keeps working.
- **Auction date (Boise)** defaults to today, or yesterday before 5 a.m. Boise time, or the newest existing report date if today has none; edit to `YYYY-MM-DD` for backfills (top-right date pill).
- **Facebook status** is checked headlessly on launch and after Sign In; it lives in the Control Room header (amber dot on the gear when signed out). **Sign In** opens the dedicated Chromium profile directly (outside Playwright automation/CDP, so captcha mouse input works) for you to sign in manually; quit the browser with Cmd+Q or click Stop afterward and the app rechecks your login.
- **Night Mode · daily at 11:05 PM** switch in **Control Room → Control** installs/removes a per-user LaunchAgent. It runs every day at 11:05 p.m. Boise time (a 5-minute watchdog covers sleep/wake and non-Boise Mac time zones), even when the app is closed. Scheduled runs are written to App Support first, then synced into your reports folder automatically while the app is open. Enabling requires the app in `/Applications`, a signed-in Facebook profile, and macOS Background Activity permission. A moon icon appears in the top bar while armed.
- **Night Mode never gives up on a blocked night.** Failed runs retry 15 minutes apart (4 tries), then once an hour until the next day's 22:00 cutoff; opening the app repairs the LaunchAgent if it drifted. When Facebook shows a login screen, checkpoint/captcha, a timeout, no auction posts, or the runtime stops, the Scrubber writes `scraperAlerts/{date}` and the **notifyScraperAlert** Function pushes a clean alert to the iPhone (“Noah, the Scrubber needs a sign-in … Tap for details”, or timeout/no-posts/stopped wording). Sign in once with the app’s **Sign In** button and the next retry finishes the night by itself. Alerts use the same iPhone-sync connection and APNs setup as the nightly bids notification.
- **iPhone app sync is automatic.** Turning Night Mode on registers this Mac as a revocable “Discount Boise Scrubber” device with no Connect click; approve it once as a Mac in Admin → Devices. Every nightly run then uploads the finished sheet, rows and total bids to the Companion's **Facebook bids** screen, and pushes a notification to every approved phone anywhere (including whether the 30% known-value goal was met). The Dashboard shows **Total bids** beside **Known value** for the selected auction date. There is no per-phone sync button; phones read the shared cloud. See [iPhone app sync](#iphone-app-sync-nightly-bid-sheets) and [Facebook bids push notifications](../docs/facebook-bids-notifications.md).
- **Test 20 Posts** runs auto-discovery + the read-only 20-post test for that date, with DeepSeek polishing enabled by default.
- **Run Auction Night** runs auto-discovery + all lots, writes the dated folder and sheets. `Allow full run without validation gate` is checked by default for manual/backfill runs; uncheck it once the comparison gate is in place. Interactive and scheduled runs share a lock so they never collide on the Chromium profile.
- **Compare / Verify** runs `fb:check` against `imports/observed-10.jsonl` (in the app data folder).
- **Reset Login…** clears the app's local profile/validation state to switch accounts.
- **Open Reports Folder** opens `~/Documents/Discount Boise Scrubbed` (or Downloads if that folder exists).
- **Activity** streams the full output in the Control Room with a progress bar and elapsed timer; **Stop Run** on the main screen terminates the running task.
- **UI screenshots:** `SCRUBBER_UI_PREVIEW=scout|reading|counting|sending|ready` opens the workshop frozen in that phase (never used in normal launches). Screenshots from the 2026-12-30 redesign are in `~/Documents/Discount Boise Scanner UI Screenshots/scrubber-workshop-*-2026-12-30.png`.
- On first launch macOS asks for access to Documents (Reports folder) — click **Allow**. The app's Chromium also needs a one-time manual sign-in; the header pill turns green when the app can open the group. Night Mode refuses to enable until that check passes.

**App data (this Mac)**
- `~/Library/Application Support/Discount Boise Scrubber/.private` — Chromium profile, validation state, DeepSeek cache
- `~/Library/Application Support/Discount Boise Scrubber/imports` — manifests/observations
- `~/Library/Application Support/Discount Boise Scrubber/Reports/<YYYY-MM-DD>/` — scheduled night-mode output (no Documents permission needed at 11:05 p.m.)
- `~/Library/Application Support/Discount Boise Scrubber/logs/` — `nightly-<date>.log`, `nightly-status.json`, launchd stdout/stderr
- `~/Library/Application Support/Discount Boise Scrubber/nightly-state/` — per-date run state, retry counter, run lock, `enabled.json`
- `~/Library/LaunchAgents/com.discountboise.scrubber.nightly.plist` — installed only while Night Mode is on
- Reports appear in `~/Documents/Discount Boise Scrubbed/<YYYY-MM-DD>/` (or `~/Downloads/Discount Boise Scrubbed` if that folder exists); scheduled reports sync there when the app launches, becomes active, or is open (checked every 30 seconds).

### Night Mode reliability

- **Schedule:** daily at 11:05 p.m. Boise time (10:05 p.m. Arizona/MST, 11:05 p.m. MDT-aware via the same Boise calendar used everywhere else). The LaunchAgent has a `StartCalendarInterval` at 11:05 local time, `StartInterval` 300-second watchdog, `RunAtLoad=true`, and a Boise-time due gate, so sleep/wake or timezone differences only delay a run by minutes.
- **Catch-up:** a missed 11:05 p.m. slot is retried on wake/heartbeat. Enabling Night Mode records `enabled.json` and a six-hour grace window, so turning it on in the afternoon does not immediately backfill the previous night; enabling just after 11:05 p.m. (until ~5:05 a.m.) detects that the latest closed auction night has no completion state and starts the full catch-up immediately. Catch-up uses a full group-feed scan (`--feed`, 1900px scroll step, 1100ms pause) rather than search waves, because search results can miss most lots; only the latest closed auction date is auto-caught-up and older days remain manual backfills.
- **Locking:** one `run.lock` is shared by scheduled and in-app runs; a stale lock from a dead PID is cleaned automatically. A scheduled run cannot start while the app is running Test 20 Posts, Sign In, or Run Full Auction Night, and vice versa.
- **Automatic recheck:** after the main pass, every `Needs review.` or `Couldn’t read.` row is re-read up to two more times with longer content/settle waits and more comment expansions; resolved rows replace the original and the run report records `recheck` counts. On Dec 28 this auto-resolved `Mon152` (Mandie Metier, $40) with no manual review needed.
- **Retries & timeout:** failed scheduled attempts retry up to 4 times with a 15-minute gap. Exit 0 (clean), 3 (issues found), and 4 (no auction posts found) are terminal for that date; login problems (exit 2) retry. A run times out after 120 minutes and terminates its child tree.
- **Outputs:** scheduled runs write to App Support (no TCC prompt at night) with `--out-dir`; the app copies new files into the reports folder using its own Documents permission. If that permission is denied, files stay safe in App Support and the app logs a sync warning.
- **Headless safety:** the LaunchAgent launches the app bundle executable directly with `--run-nightly-cli`; a custom `@main` launcher intercepts it before SwiftUI starts, so there is no window, Dock icon, or logged-in GUI session needed (the Mac must be awake and the user logged in). The scheduled process only uses App Support plus outbound Facebook/DeepSeek traffic.
- **Logs/status:** `Nightly` logs are per-date, append with retry headers, and rotate at 8 MB. Mission Control shows the latest scheduled run state (clean, review items, empty, failed, stopped, or running) and a Next Run label. While a scheduled run is active, the app reads its status/log live every second: the header shows **NIGHT RUN**, Mission Control shows its progress/elapsed time, and **Live Activity** switches to the scheduled run's log tail so you can watch discovery and reading in real time. Disabling unloads the agent, verifies it is no longer loaded, removes the plist/enable marker, and stops any in-progress scheduled run.

On first app launch you must sign in once in the app's Chromium window. The app's Chromium has its own bundled runtime/signature, so the earlier terminal profile's cookies are not reused; after signing in, the app keeps its own session.

### iPhone app sync (nightly bid sheets)

The Scrubber is meant to run on the **warehouse Mac** — a separate MacBook that
stays at the warehouse and runs 24/7 — not the development MacBook where the
project was built. The connection, Facebook profile, reports and LaunchAgent
all live on the warehouse Mac; only the finished night’s sheet, rows and total
bids travel to the iPhone app through the shared Firebase project
(`discount-boise-auction` by default). One Firestore document per Boise auction
date is written at `facebookAuctions/<YYYY-MM-DD>` by an approved Scrubber
device:

- `summary` — total bids (`totalBidValue`, `totalBidsLabel`), sold, no bids,
  needs review, couldn't read and lot count;
- `rows` — the same Auction # / Bid / Winner / Description rows as the sheet;
- `sheets.xlsx` and `sheets.csv` — the downloadable files as Firestore bytes.

No Facebook cookies, profile data, DeepSeek keys or other local files are
uploaded. The phone reads the document; it never writes it.

**Automatic connection on the warehouse Mac (no sync button)**

Do this on the warehouse Mac (the installed app), not on the development
MacBook. The connection does not transfer between Macs and the dev MacBook does
not need to stay connected.

1. Sign in to Facebook and turn **Night Mode ON** in **Control Room → Control**.
   Turning Night Mode on automatically registers this Mac as a pending
   “Discount Boise Scrubber” device and prints its approval code in the Activity
   log / row. There is no Connect button to click. (If Night Mode was already on
   from an older build, toggle it off then on once.)
2. In **Discount Boise Companion → Admin → Devices** (or the Mac Admin app)
   approve **Discount Boise Scrubber** as a Mac. The row polls quietly and turns
   **ON** by itself.
3. Only a Firebase refresh token is stored in the macOS Keychain
   (`DiscountBoiseScrubberFirebase`) on the warehouse Mac; no password is stored
   or printed. The device is revocable like any other device in Admin →
   Devices.
4. Every approved phone running the Companion sees the night from anywhere
   (Firestore + APNs; no same-network requirement) — nobody taps sync on the
   phones. New phones still follow the normal one-time viewer approval in
   Admin → Devices.

The Scrubber reuses the existing approved-Mac device role so no new Admin role
is required yet. In this app it writes only `facebookAuctions`, but that role
carries the same warehouse device permissions as a Scanner Mac until the device
is revoked; a narrower Scrubber-only role would be a separate rules + Admin
change.

**Automatic nightly upload**

Every `fb:nightly` run (manual full night or the 11:05 PM LaunchAgent) writes
the report and sheets, then uploads the night automatically when connected.
`--no-publish` skips the upload. If the Mac is offline or upload fails, the run
still completes; it retries within the run, saves a pending marker under
`nightly-state/cloud-publish-pending/`, retries that marker at the start of the
next nightly run, and can be retried immediately with:

```sh
npm run fb:publish -- --date 2026-12-28
```

`fb:publish` uses the newest local report by default and looks in App Support
Reports, `~/Documents/Discount Boise Scrubbed`, then
`~/Downloads/Discount Boise Scrubbed`; pass `--out-dir` if the files live
somewhere else. `npm run fb:connect -- --status` prints the connection state as
JSON, and `npm run fb:connect -- --reset` re-registers a new device (for
example after the old one was revoked).

**Deployment notes**

- The `facebookAuctions` Firestore rules must be deployed for the device write
  and viewer read to work; until then the Companion shows “Facebook bids aren't
  available yet” and the nightly upload is refused. Rules deploys are separate
  owner-approved actions.
- Rebuild and reinstall the Mac app (`./scripts/build-mac-app.sh`) after pulling
  this change so the bundled runtime includes `src/facebook/cloud.js` and the
  updated CLI; the installed app's LaunchAgent runs its own bundled copy.
- Use `DISCOUNT_BOISE_FIREBASE_PROJECT_ID=discount-boise-dev-2026` (and the dev
  API key if needed) to test against the dev project; the default is production.
  The saved connection is tied to its project; `--reset` switches projects.
- Days already scrubbed on this development MacBook are not uploaded by the
  warehouse Mac automatically because the reports live on this Mac. Copy a
  dated folder (`~/Library/Application Support/Discount Boise Scrubber/Reports/<date>/`)
  to the warehouse Mac, or run `npm run fb:publish -- --date <date> --out-dir <folder>`
  on a connected Mac, if a historical night needs to appear on the iPhone.

### Setting up the separate warehouse Mac (24/7) — AirDrop the project folder

AirDrop the `Facebook Group Scrub` project folder from this MacBook to the
**one** warehouse MacBook Pro. The folder is self-contained for the visible app
UI: keep `build/` (it contains `build/mac/Discount Boise Scrubber.app`, the
bundled Node runtime and Playwright Chromium). Open the UI from inside the
project folder with **Open Scrubber UI.command** (or double-click
`build/mac/Discount Boise Scrubber.app`). Opened from inside the project folder,
the app runs this folder's live `src/facebook` code, so Node fixes/updates pulled
into the folder apply on the next run without rebuilding the UI.

**Only one Mac should run the Scrubber.** Night Mode is disabled on the
development MacBook; do not enable it there again. The warehouse Mac has its
own LaunchAgent, Keychain connection and Facebook login.

1. **Copy the folder** to the warehouse Mac (any stable location; keep `build/`
   for the app UI and bundled runtime). Optional trims to shrink the AirDrop:
   `dist/`, `output/`, old `backups/` and `.private/`. Excluding or deleting
   `.private/` on the warehouse Mac gives a clean, fresh Facebook sign-in
   (copying it brings this MacBook's browser profile/cookies and test cache).
   If macOS quarantine blocks the ad-hoc app after AirDrop, right-click → Open
   once or run `xattr -dr com.apple.quarantine "Facebook Group Scrub"`.
2. **Open the visible UI:** double-click **Open Scrubber UI.command** (or the
   app under `build/mac`). Click **Sign In** in the UI (or double-click
   **Sign In to Facebook.command**) and sign in manually in the Chromium window;
   close it with Cmd+Q. The DeepSeek key is optional/per-Mac.
3. **Enable Night Mode in the UI** (`Control Room → Control → Night Mode`).
   Turning it on automatically registers this Mac as “Discount Boise Scrubber”
   (no Connect button) and shows the approval code; approve it once as a Mac in
   Admin → Devices. The LaunchAgent runs the app's Night Mode every 5 minutes,
   fires at 11:05 PM Boise time even with the window closed, catches up after
   sleep/wake, retries blocked nights (15 min ×4, then hourly until the next
   day's 22:00 cutoff), sends blocked alerts, and auto-uploads each night's
   sheet to every approved iPhone anywhere. Keep the project folder at the same
   path after enabling; retoggle Night Mode if you move it.
4. **Keep the warehouse Mac running 24/7:** plugged in, logged in on the same
   user account, sleep disabled in System Settings → Lock Screen / Energy, and
   allow **Discount Boise Scrubber** in Login Items & Extensions → Allow in the
   Background if macOS asks. A reliable network is required for Facebook +
   Firestore.
5. **Folder-only fallback (no visible UI):** **Enable Night Mode.command** /
   **Disable Night Mode.command** / **Night Mode Status.command** run
   `src/facebook/nightly-daemon.js` directly from the folder with the same
   retry/alert/sync behavior and store data inside the folder. Don't enable the
   app Night Mode and the folder daemon at the same time.
6. **What travels / does not:** the folder transfers code, dependencies, the
   built UI, and bundled Chromium; Facebook login, macOS Keychain connection
   (stored per Mac on first enable), App Support reports/logs and the
   LaunchAgent are per-Mac. Approved phones anywhere read the cloud copy and
   receive pushes — phones have no sync button and no same-network requirement.
   New phones still get the normal one-time viewer approval in Admin → Devices.
7. **Updating later:** Node fixes pushed to the project source (when managed in
   GitHub, `git pull` in the folder) apply to the next UI/CLI run; Swift UI
   changes need a rebuilt `build/mac` app via `./scripts/build-mac-app.sh` and
   replacing the folder copy. Do not delete `nightly-state/`, `logs/`,
   `Reports/`, `.private/` when updating.

**Preview the real Dashboard with local bid data (no Firebase rules needed)**

On an already-active/signed-in Companion phone, `-dayzixBidsPreview YES`
replaces only the Facebook bids query with a local Firestore-shaped preview, so
the real Dashboard shows Live Known value, Total bids, the 30% goal and the
Bids sheet without deploying rules or writing Firebase. `npm run fb:preview --
--date 2026-12-28 --out /tmp/bids-preview.json` writes the local preview from a
finished report on this Mac; copy it into the phone app's Documents container
as `bids-preview.json` (see `ios/README.md`) and launch with
`-dayzixBidsPreview YES`. The 2026-12-30 preview screenshot is in
`~/Documents/Discount Boise Scanner UI Screenshots/facebook-bids-iphone-preview-2026-12-30.png`.

### iPhone app sync troubleshooting

| Symptom | What to do |
|---|---|
| Row says “Automatic — turning Night Mode on…” | Turn Night Mode off then on once (or on a fresh Mac simply turn it on); the app registers itself without a Connect click. |
| Waiting for one-time approval | Approve “Discount Boise Scrubber” (Mac role) in Admin → Devices; the row polls automatically and turns ON. |
| Revoked | Restore it in Admin → Devices, or turn Night Mode off and on again to register a new device. |
| Nightly log says upload failed | Check the Mac's internet; run `npm run fb:publish -- --date <date>` once online. Pending uploads also retry on the next nightly run. |
| iPhone shows “Facebook bids aren't available” | The `facebookAuctions` rules are live (deployed 2026-12-30); make sure the phone is on the production build and refresh / relaunch. If it persists, check the rules deploy for that project. |
| iPhone shows “No bids sheet for this day” | Pick another night in **Open bids sheets**; the Scrubber only uploads dates that finished with a sheet. |

**AirDropping the project folder (primary — with visible app UI)**
- Artifact for the one warehouse Mac is the `Facebook Group Scrub` folder itself
  (see *Setting up the separate warehouse Mac (24/7) — AirDrop the project
  folder* above).
- Keep `build/` — it has the visible Night Workshop app (`build/mac/Discount
  Boise Scrubber.app`), bundled Node runtime and Playwright Chromium. Open it
  with **Open Scrubber UI.command** or double-click the app inside the folder;
  opened from the folder it uses the folder's live `src/facebook` source.
- Optional trims: `dist/`, `output/`, old `backups/`, `.private/` (fresh login).
  Removing `build/` removes the bundled UI/runtime (then install Node 20+ and
  run `npm install && npx playwright install chromium` for folder-only mode).

**AirDropping the optional app bundle**
- Works on Apple Silicon (arm64) Macs running macOS 14 or newer.
- AirDrop the zip (or the `.app`), unzip, and move it to `/Applications`.
- It is ad-hoc signed, not notarized: the first launch on another Mac needs right-click **Open** (or System Settings → Privacy & Security → Open Anyway). If macOS still blocks it: `xattr -dr com.apple.quarantine "/Applications/Discount Boise Scrubber.app"`.
- Login, outputs, manifests, and Night Mode do **not** travel in the app: sign in fresh on the new Mac, copy `~/Documents/Discount Boise Scrubbed` if you want history, and turn Night Mode on again there (the LaunchAgent is per-Mac and must point at `/Applications`). The DeepSeek Keychain key is per-user/per-Mac; add it on the new Mac with `security add-generic-password -U -a "$USER" -s "DiscountBoiseDeepSeek" -w '<key>'` (or let it fall back to heuristic descriptions).
- The app is ad-hoc signed, so macOS may re-ask for Documents access after a local rebuild or treat Background Activity as new; click **Allow** and check System Settings → General → Login Items & Extensions → Allow in the Background for **Discount Boise Scrubber** if Night Mode appears blocked.

## Run it

Requirements: Node.js 20+ (tested on Node 24) and Playwright Chromium. Dependencies and Chromium are already installed in this workspace.

```sh
npm run demo
```

What the command does:

- Starts a local server with 300 fake auction posts (288 unique lots + 12 duplicate posts) at a random `127.0.0.1` port.
- Visits every post with headless Chromium (8 concurrent pages) and resolves comments before the cutoff.
- De-duplicates by lot number, keeping the first post for each lot.
- Verifies the daily rows before saving (see [Verification](#verification)).
- Atomically writes `output/auction-close-YYYY-MM-DD.csv` using the Boise calendar date of the cutoff.
- Prints a summary, a 12-row sample report, capped review notes, the saved path, and the run time.

On a fresh machine, run the setup once:

```sh
npm install && npx playwright install chromium
```

## Cutoff and options

The default cutoff is **22:00 Boise time on the current Boise date**. Override it when needed:

```sh
npm run demo -- --close-in 5m
npm run demo -- --closing "2026-12-26 22:00"
npm run demo -- --closing "2026-12-28T05:00:00Z" --out-dir output
npm run demo -- --print-all
```

| Option | Meaning |
| --- | --- |
| `--close-in <duration>` | Cutoff relative to now: `90s`, `5m`, `1h`. A bare number means minutes. |
| `--closing <datetime>` | Explicit cutoff. Without a zone it is Boise local time (`YYYY-MM-DD HH:mm`, 24-hour); ISO 8601 with `Z` or an offset is also accepted. Cannot be combined with `--close-in`. |
| `--out-dir <dir>` | Directory for the date-stamped daily CSV. Default: `output/`. Cannot be combined with `--out`. |
| `--out <file>` | Explicit CSV path. Skips date-stamped naming. Cannot be combined with `--out-dir`. |
| `--print-all` | Print all 288 daily rows instead of the 12-row sample report. |
| `-h`, `--help` | Show usage. |

Boise local times that happen twice during the fall DST change (for example `2026-11-01 01:30`) are rejected as ambiguous; pass an explicit offset (`-06:00` for the first/MDT occurrence, `-07:00` for the second/MST occurrence). Nonexistent local times during the spring DST jump (for example `2026-03-08 02:30`) are also rejected.

### Daily report files

- The filename uses the **Boise calendar date of the cutoff**: `2026-12-28T05:00:00Z` is `2026-12-27 22:00:00 MST` in Boise, so it writes `auction-close-2026-12-27.csv`.
- Reports for other dates are never touched. Running again for the same cutoff date refreshes only that date's file (written to a temp file and renamed into place).
- An explicit `--out` bypasses daily naming and writes exactly where you point it.

## Example output

```text
Closing time (Boise): 2026-12-27 22:00:00 MST
Report date (Boise): 2026-12-27
Demo posts: 300 fake auction posts (288 unique lots, 12 duplicate posts skipped) at http://127.0.0.1:50162
Scenario coverage: 116 standard, 50 out-of-order comments, 24 at-closing comments, 40 after-closing comments, 28 no-comment lots (20 empty, 8 late-only), 14 missing timestamps, 16 failed loads, 12 duplicate posts
Verification: PASS - 288/288 unique lots appear exactly once
Status counts (kept separate): OK 230 | No comments. 28 | Couldn’t read. 16 | Needs review. 14

Sample report (12 of 288 rows from the daily CSV):
post_url,title,lot_number,latest_commenter,comment_time,status
http://127.0.0.1:50162/posts/lot-001,Lot 1 — Vintage Schwinn Bicycle,1,Skyler Chen,2026-12-27 21:57:00 MST,OK
http://127.0.0.1:50162/posts/lot-002,Lot 2 — Handmade Walnut Cutting Board,2,Taylor Lee,2026-12-27 21:57:00 MST,OK
http://127.0.0.1:50162/posts/lot-003,Lot 3 — Antique Brass Lantern,3,Parker Lee,2026-12-27 21:54:00 MST,OK
http://127.0.0.1:50162/posts/lot-004,Lot 4 — Mid-Century Ceramic Vase,4,Diego Rivera,2026-12-27 22:00:00 MST,OK
http://127.0.0.1:50162/posts/lot-005,Lot 5 — Cast Iron Skillet,5,Taylor Rivera,2026-12-27 21:57:00 MST,OK
http://127.0.0.1:50162/posts/lot-006,Lot 6 — Wool Pendleton Blanket,6,Sam Shah,2026-12-27 21:54:00 MST,OK
http://127.0.0.1:50162/posts/lot-007,Lot 7 — Signed Landscape Print,7,Quinn Shah,2026-12-27 21:57:00 MST,OK
http://127.0.0.1:50162/posts/lot-008,Lot 8 — Vintage Leather Satchel,8,Taylor Shah,2026-12-27 21:58:00 MST,OK
http://127.0.0.1:50162/posts/lot-016,Lot 16 — Leather-Bound Book Set,16,,,Couldn’t read.
http://127.0.0.1:50162/posts/lot-018,Lot 18 — Vintage Fly Fishing Rod,18,,,No comments.
http://127.0.0.1:50162/posts/lot-019,Lot 19 — Brass Ship's Bell,19,,,Needs review.
http://127.0.0.1:50162/posts/lot-025,Lot 25 — Turquoise Cuff Bracelet,25,,,No comments.

Review notes (5 of 30):
- Lot 16 — Leather-Bound Book Set: The post returned HTTP 503.
- Lot 19 — Brass Ship's Bell: Comment by Parker Carter has an unclear time ("a little while ago").
- Lot 20 — Woven Willow Picnic Basket: Comment by Diego Diaz has an unclear time ("just now").
- Lot 24 — Vintage Wooden Ski Pair: The post returned HTTP 500.
- Lot 27 — Classic Board Game Set: Comment by Avery Grant has an unclear time ("timestamp missing").

Daily CSV saved to: /Users/dayzix/Documents/Facebook Group Scrub/output/auction-close-2026-12-27.csv
Run time: 2.28s
```

Run time varies by machine, with about 2–4 seconds typical locally for 300 posts.

## CSV columns and statuses

| Column | Value |
| --- | --- |
| `post_url` | URL of the canonical post that was visited. |
| `title` | First non-empty line of the post body, trimmed. For failed loads, the fallback title from the demo post index when available. |
| `lot_number` | Digits, with an optional letter suffix or range, from the first `Lot 14`, `Lot 14A`, `Lot #14-15`, `Lot No. 14`, etc. The title line is checked first, then the rest of the body. Fallback lot metadata from the post index is used for failed loads. |
| `latest_commenter` | Author of the latest comment at or before the cutoff. Blank unless status is `OK`. |
| `comment_time` | That comment's time in Boise time: `YYYY-MM-DD HH:mm:ss MST` or `MDT`. |
| `status` | `OK`, `No comments.`, `Couldn’t read.`, or `Needs review.` |

Status rules:

- `OK`: a comment at or before the cutoff was found. A comment exactly at the cutoff counts; later comments are ignored. If comments share the latest timestamp, the later one in page order wins.
- `No comments.`: the post was readable, but no comments exist at or before the cutoff (none at all, or only comments after the cutoff). Commenter and time are blank.
- `Couldn’t read.`: the post failed to load or its core markup could not be read (HTTP/network failure, missing or empty post body, no readable first line, or missing comments section). Title and lot are kept from fallback index metadata if available; commenter and time are blank.
- `Needs review.`: the post was readable, but a comment has a missing/unclear time, a comment before the cutoff has no readable author, or the lot number is missing. Commenter and time are blank, and title/lot are kept. A blank author on a comment clearly after the cutoff is ignored.

Any unclear comment time on a readable post triggers `Needs review.` because that comment could have arrived before the cutoff. A zone-less comment timestamp is read as Boise local time; during the repeated fall-back hour it is treated as unclear.

### De-duplication

- Posts are keyed by normalized lot number (trimmed, uppercase). The first post in input order is canonical; later posts with the same lot are skipped and counted.
- In the demo, 300 posts collapse to 288 unique lots (12 duplicate posts skipped), so the daily CSV has 288 data rows.
- Duplicate posts still have distinct URLs, so you can confirm the canonical first URL is the one kept.

### Spreadsheet safety

CSV cells that begin with `=`, `+`, `-`, `@`, tab, or carriage return (ignoring leading spaces) are prefixed with `'` before normal CSV quoting so Excel and Numbers treat them as text.

## Demo dataset

`src/demo-data.js` deterministically generates these 300 fictional posts relative to the chosen cutoff:

| Scenario | Unique lots | What it contains | Expected status |
| --- | --- | --- | --- |
| `standard` | 116 | 2–3 comments before the cutoff, listed chronologically | `OK` |
| `out-of-order` | 50 | 3 comments before the cutoff; DOM order is `−2m`, `−24m`, `−11m`, so the winner appears first in the DOM | `OK` |
| `at-closing` | 24 | Comments at `−17m`, exactly `0m` (cutoff), and `+4m`; the exact-cutoff commenter wins | `OK` |
| `after-closing` | 40 | Comments at `−19m`, `−6m`, `+2m`, `+11m`; the `−6m` commenter wins | `OK` |
| `no-comments` | 20 | No comments | `No comments.` |
| `late-only` | 8 | Comments only at `+3m` and `+14m` | `No comments.` |
| `missing-timestamp` | 14 | A valid pre-cutoff comment plus a comment with no valid timestamp ("timestamp missing", "a little while ago", "just now") | `Needs review.` |
| `failed-load` | 16 | Post pages returning HTTP 500, 503, or 404; lot and title come from the manifest | `Couldn’t read.` |
| **Unique lots total** | **288** | 230 `OK`, 28 `No comments.`, 16 `Couldn’t read.`, 14 `Needs review.` | |
| Duplicate posts | +12 posts | Separate URLs repeating 12 existing lots; skipped by de-duplication | Not in CSV |
| **Posts total** | **300** | 288 canonical lots appear once each in the daily CSV | |

For failed loads, the demo post index passes `{ url, lot_number, title }` to the scraper so the row can still be keyed by lot and marked `Couldn’t read.` instead of disappearing.

## Verification

Before writing the daily CSV, `src/demo.js` runs `verifyDailyRows` and refuses to save if anything fails:

- Every expected lot (1–288) appears exactly once; no blank, duplicate, missing, or unexpected lots.
- Rows use only the four statuses, and the three special statuses are distinct.
- `OK` rows have both a commenter and a comment time; every non-`OK` row has both blank.
- All three special demo statuses are present.

The sample prints `Verification: PASS ...` and the separate status counts on every run.

## Private Facebook group reader (local, manual sign-in)

This workspace now includes a local, read-only Facebook reader built on Playwright. It uses its own dedicated Chromium profile, never handles your password, and never installs a schedule. Nothing is logged into Facebook automatically.

The real validation comparison cannot complete until you (1) sign in yourself in the dedicated window, (2) run the auto-discovered read-only test after the auctions close, and (3) fill in your Facebook observations with `fb:check`. Until `fb:check` passes, the nightly run stays locked. Auto-discovery removes the need to send post links manually; a manual manifest still works too.

### 1. Dedicated profile and manual sign-in

```sh
npm run fb:login
# optional: npm run fb:login -- --url "https://www.facebook.com/groups/<your-group>/"
```

- Opens a headed Chromium window using `.private/facebook-profile/` (mode `0700`, gitignored). It does not touch your personal Chrome profile.
- Sign in yourself, complete any checkpoint yourself, then close all Chromium windows; the helper exits automatically when the last window closes. The local profile stays on this Mac.
- Sign-in launches the bundled Playwright Chromium executable directly with the same dedicated profile flags (`--password-store=basic --use-mock-keychain`), so captcha input works and headless test/nightly share the same session storage.
- The tool never reads, types, stores, or logs passwords, cookies, or session tokens.
- `fb:test` and `fb:nightly` reuse this profile headlessly by default (`--headed` shows the window). If the profile is locked, close any other window using it first.

### 2. Read-only test on 10 real auction posts

#### Automatic discovery (no links needed)

After signing in, let the tool find the posts itself:

```sh
npm run fb:test -- --auto --closing "2026-12-27 22:00"
```

- Uses the configured group by default (`https://www.facebook.com/groups/1417128775568470`, Discount Boise Auctions); override with `--group <url>`.
- Opens the group feed with the dedicated profile, scrolls read-only, expands truncated `See more` captions, and finds auction posts whose stated closing date matches the Boise date of `--closing` (default: today). It never clicks Like/Comment/Share/Post.
- Saves the first N discovered auction posts to `imports/facebook-test-10.jsonl` (photo-viewer URLs, lots, per-post closing times) and then reads them one at a time. **Auto defaults to 20 posts**; override with `--posts <n>`.
- Pacing is intentionally gentle: 3000 ms base delay between posts with +/-25% random jitter, plus 1800 ms +/-20% jitter between discovery scrolls, and one post at a time. A 20-post live run took about 3.4 minutes including discovery.
- Each post's own `Auction Ends ... (MST)` line sets its cutoff. Real posts in this group close in waves (observed 10:10, 10:20, and 10:30 p.m.), so the run-level `--closing` is only the auction-date filter and fallback; the actual cutoff used is shown per row (`post` or `manifest` source) and in the test CSV.
- Prints a readable per-post result list with **auction number, item description, last commenter, comment time, cutoff, and status**. The full item description is also written to the `item_description` column of the test CSV (useful when the first line is just `Note: Blue`/`Note: Gray`).
- Auto-discovered manifests do not need `test_role` flags. `fb:check` passes when all posts match and at least one matched post has comments both before and after its cutoff (explicit `busy_both_sides` entries are preferred when present).
- Run this after the auctions close. Before closing, after-cutoff counts are 0 and the busy-thread requirement cannot be verified yet. A real post with no closing line anywhere (observed: Sun241) is `Needs review.` until a closing time is supplied.

To inspect the discovered list without reading posts:

```sh
npm run fb:discover -- --closing "2026-12-27 22:00" --max-posts 300
```

This writes `imports/facebook-posts-discovered.jsonl` and prints discovered lots, unresolved closing times, scroll count, and skipped cards. `--out`, `--group`, `--max-posts`, `--max-scrolls`, and `--scroll-pause-ms` are available.

#### Manual manifest (optional)

Create `imports/facebook-test-10.jsonl` (gitignored) with exactly 10 unique post URLs and 10 unique lot numbers. `closes_at` is optional; `test_role: "busy_both_sides"` is also optional.

```jsonl
{"post_url":"https://www.facebook.com/photo/?fbid=<photo-id>&set=g.<group-id>","lot_number":"Sun191","closes_at":"2026-12-27T22:10:00-07:00","title_hint":"Lot 14 — Vintage Schwinn Bicycle","test_role":"busy_both_sides"}
```

Run:

```sh
npm run fb:test -- --closing "2026-12-26 22:00"
```

What the read-only reader does:

- Navigates to each post with the dedicated profile and checks for login/checkpoint screens first. A login problem stops immediately with exit code 2; it is never written as a post row.
- Expands comment/reply controls whose labels match only `View/See/Load/Show ... comments` or `replies` (never Like, Comment, Share, Reply, or composer controls).
- Hovers relative timestamp links (including nested timestamp spans in the photo-viewer panel) to read Facebook's absolute tooltip timestamp, parsed in Boise time. It waits out lingering tooltips so a previous comment's time cannot bleed into the next one.
- Parses the first line as title, extracts the lot from `Auction Number - Sun191` or `Lot 14` labels, reads the post's stated closing time, and selects the latest commenter at or before that cutoff (exact cutoff included, after-cutoff ignored).
- Extracts the winning bid from the winning comment's text (`30`, `$40`, `I bid 35`, etc.) and formats it as `$35.00`. A winning comment with no readable bid becomes `Needs review.` instead of guessing.
- Builds a short, readable description (about 60 characters max) from the item description: skips leading `Note: Blue`/`Note: Gray` lines, stops at `Auction Number`, then trims at natural boundaries/specs so the sheet shows things like “Bedsure Checkered Fleece Throw Christmas Blanket Gift” instead of a 200-character product title.
- Marks a thread `Needs review.` instead of guessing if any of these occur:
  - a `View more` comments/replies control remains after the expansion limit or stops making progress
  - Facebook says comments were filtered out by `Most relevant`
  - conflicting comment counts are shown, or the declared count differs from the number read
  - zero comments are found without confirmation that the comments area is empty
  - a comment has no readable author or an unclear/missing timestamp
  - the post text, first line, or lot number cannot be read, or the lot differs from the manifest
  - a real Facebook post has no readable closing line and the manifest supplies no `closes_at`
  - the post's closing line disagrees with the manifest's `closes_at` by more than a minute
- Marks failed/unavailable post loads `Couldn’t read.` and keeps fallback lot/title from the manifest.
- Uses full Chromium (`channel: "chromium"`) for both headed sign-in and headless reads so the saved login is shared reliably.

Outputs (by default saved under `Discount Boise Scrubbed/<YYYY-MM-DD>/` in Downloads, or in Documents when the folder exists only there; passing `--out-dir` writes directly to that folder instead):

- `facebook-test-sheet-<Boise-date>.xlsx` — **auction sheet in the requested spreadsheet format**: day/date header (`SUNDAY` / `12/27`), then `Auction # | Bid | Winner | Description`. The XLSX has a green day/date header, gray headers, blue underlined winners, currency-formatted numeric bids, green rows for `No comments.`, amber rows for `Needs review.`, and light-red rows for `Couldn’t read.`. Lots are sorted naturally (Sun232 → Sun251). Below the table it appends summary lines: `<n> no bids` (clean no-comment lots), `<n> needs review` (only when greater than zero), `<n> sold`, and `$<total> total bids` (sum of winning Bid values).
- `output/facebook-test-sheet-<Boise-date>.csv` — the same four-column sheet layout as CSV (day/date header row + `Auction #,Bid,Winner,Description` + rows; blanks for no-comment rows, status text in Winner for unresolved rows).
- `output/facebook-test-<Boise-date>.csv` — detailed reader results with per-post cutoff (`closing_time`), full `item_description`, `bid`, short `description`, before/after comment counts, completeness, and review reasons.
- `.private/facebook-test-latest.json` — local machine-readable result used by `fb:check` (stores `post_count` and sheet paths).
- `imports/observed-10.template.jsonl` — observation template to copy and fill (the `-10` filename is kept for compatibility; it contains one line per post in the run, so 20 lines for a default auto run).

Any test run clears any previous pass marker.

### 3. Compare with what you see in Facebook

Copy the template to `imports/observed-10.jsonl`, open each post in Facebook, and fill what you see. For a post with no comments before the cutoff, set `observed_no_comments` to `true` and leave the last commenter blank.

```jsonl
{"post_url":"https://www.facebook.com/groups/<group-id>/posts/<post-id>/","observed_title":"Lot 14 — Vintage Schwinn Bicycle","observed_lot_number":"14","observed_last_commenter":"Sam R.","observed_no_comments":false}
```

Then run:

```sh
npm run fb:check -- --observed imports/observed-10.jsonl
```

- Compares title, lot number, and last commenter before each post's cutoff for every post (or the observed no-comments result).
- Writes `output/facebook-test-comparison-<Boise-date>.csv`.
- Passes only when every row from the test run is resolved (`OK` or `No comments.`) and matches, and at least one matched post has comments both before and after its cutoff (flagged `busy_both_sides` entries are preferred when present). The expected count comes from the latest test result (`post_count`: 20 for default auto, 10 for a manual manifest unless overridden).
- On a pass, writes the local gate `.private/facebook-test-pass.json`. A failed check or a new `fb:test` run removes the gate.

### 4. Nightly run for all 300 lots (prepared and gated; optional Night Mode)

Automatic mode discovers the auction posts from the group feed and writes the manifest itself:

```sh
npm run fb:nightly -- --auto --closing "2026-12-27 22:00"
```

- Discovers auction posts closing on the Boise date of `--closing` (up to `--expected-posts`, default 300; `--max-posts` overrides the cap), saves them to `imports/facebook-posts-300.jsonl`, then reads every discovered post using its stated closing time.
- Defaults to a gentle 3000 ms base delay between posts with +/-25% jitter (`--delay-ms`). Discovery scrolls with 1800 ms +/-20% jitter.
- Writes the auction sheet `Discount Boise Scrubbed/<Boise-date>/facebook-auction-sheet-<Boise-date>.xlsx` and `.csv` (with the summary lines below the table) in the same `Auction # | Bid | Winner | Description` format, plus the detailed `facebook-auction-close-<Boise-date>.csv` and `facebook-nightly-<Boise-date>-run-report.json` in that date folder. The base folder is `~/Downloads/Discount Boise Scrubbed` or `~/Documents/Discount Boise Scrubbed` if that exists and Downloads does not.
- Sheet mapping: `OK` rows show dollar bid, winner, and short description; `No comments.` rows are highlighted green with Bid/Winner blank; `Needs review.` rows are amber and put `Needs review.` in Winner; `Couldn’t read.` rows are light red with `Couldn’t read.` in Winner. The Description remains visible so empty/error rows are still identifiable.
- The run report lists: discovery found count and shortfall versus 300, `missingLots`, `unexpectedLots`, `Couldn’t read.` posts, `Needs review.` posts, unresolved closing times, login problem details, and run time.
- A manual manifest is still supported: create `imports/facebook-posts-300.jsonl` with exactly 300 unique lots/URLs and run `npm run fb:nightly` without `--auto`. Each entry may include `closes_at`.
- Refuses to run unless `.private/facebook-test-pass.json` is a valid pass marker from a completed 10+ post validation run (20 posts for default auto).
- A login/checkpoint problem during discovery or reading stops immediately (exit code 2), writes a report with `loginProblem` and `stage` (if the output folder is writable), and writes no daily CSV. Issues such as missing lots, discovery shortfall, unreadable posts, or review rows exit with code 3. A clean run exits 0. `--auto` discovery that finds zero matching auction posts exits 4 (terminal for Night Mode, no retry storm). Usage/precondition errors exit 1. If the group feed stalls with skeleton placeholders before reaching the bottom, discovery exits 5 and refuses to write an incomplete manifest (Night Mode retries later instead of producing a short sheet).
- No launchd job or cron entry is installed unless you enable Night Mode in the Mac app (or run `npm run fb:nightmode -- --enable ...`). With Night Mode off, nothing runs on a schedule.

### Past-date backfill (already-closed auctions)

For a past Boise date, `fb:discover` automatically searches each closing wave (`Auction Ends M/D at 8:50pm` through `10:40pm`) instead of scrolling through all of today’s posts. Search results can be fuzzy/limited, so `--feed` scans the main feed instead (slower but more complete; incremental manifest saves protect progress).

```sh
# 1) Build the day's manifest (progress is saved after each new lot)
npm run fb:discover -- --closing "2026-12-26 22:00" --feed --max-posts 1000 \
  --scroll-step-px 1900 --scroll-pause-ms 1100 --out imports/facebook-posts-2026-12-26-main.jsonl

# 2) Read every closed lot, pace it gently, and write the day's sheet
npm run fb:nightly -- --manifest imports/facebook-posts-2026-12-26-main.jsonl \
  --closing "2026-12-26 22:00" --expected-posts 0 --allow-unvalidated --delay-ms 2500
```

`--expected-posts 0` accepts every entry in the manifest without a 300-lot shortfall. `--allow-unvalidated` is an explicit manual override for backfills when the validation marker has not been issued; the run report records `validationGate: "overridden"`. For 12/26/2026 this found 248 Saturday lots (`Sat250`–`Sat1`; `Sat153` and `Sat172` did not appear in the feed/search), producing `output/facebook-auction-sheet-2026-12-26.xlsx` + `.csv`: 241 `OK`, 6 `No comments.`, 1 `Needs review.` (`Sat183`, winning comment had no readable bid amount). The read phase took 1725 s with jittered pacing.

### Real-site caveat

The Facebook reader uses conservative semantic DOM heuristics rather than fixed obfuscated class names. It has been exercised against the real signed-in group:

- Photo-viewer posts (`/photo/?fbid=...&set=g...`) render content outside `role="main"` in a right-hand `role="complementary"` panel, use `Auction Number - Sun191` labels, relative aria labels like `52 minutes ago` / `about an hour ago`, hover-only timestamps, and nested timestamp spans.
- Feed discovery reads `[role="feed"]` cards, collects `/photo/?fbid=...&set=gm.<post-id>` links, expands truncated `See more` captions to recover hidden `Auction Ends` lines, and filters by the stated closing date.
- Real posts close in waves (observed 10:10, 10:20, and 10:30 p.m. MST). Each post's stated closing line now drives its own cutoff. A real post with no closing line is marked `Needs review.` unless the manifest supplies `closes_at`.
- Supported lot patterns include `Auction Number - Sun191` (letters/numbers), `Auction #14`, and `Lot 14`/`Lot No. 14`.

Facebook changes its DOM frequently, so the full comparison (auto default: 20 posts) and pass gate are still required before the nightly run is unlocked. A live 20-post auto run on the real group successfully discovered Sun251–Sun232, extracted bids/winner/short descriptions, generated `output/facebook-test-sheet-2026-12-27.xlsx` + `.csv`, and marked Sun241 `Needs review.` because that post has no closing line. Anything uncertain is intentionally reported as `Needs review.`; expect selector tuning if Facebook serves a different layout.

## DeepSeek layer (enabled by default)

DeepSeek acts as a small catalog editor for the sheet: it rewrites long product titles into cleaner short descriptions. It does **not** decide winners, bids, cutoffs, or statuses—the deterministic reader still owns those.

- API key lives in macOS Keychain service `DiscountBoiseDeepSeek` (or `DEEPSEEK_API_KEY` env). It is never written to repo files, cache files, or logs. Keychain lookup has a 5-second timeout so an unattended run cannot hang on a locked keychain; the run falls back to heuristic descriptions (and the Brain falls back locally).
- **Enabled automatically** when a key is available for `fb:test` and `fb:nightly`; disable per run with `--no-ai`. (`--ai` is still accepted for compatibility.) Optional `--ai-model deepseek-v4-pro` (default `deepseek-flash`):
  ```sh
  npm run fb:test -- --auto --closing "2026-12-27 22:00"
  npm run fb:nightly -- --auto --closing "2026-12-27 22:00"
  npm run fb:test -- --auto --no-ai --closing "2026-12-27 22:00"
  ```
- Only long item titles (>60 characters) are sent, batched 20 at a time, along with a synthetic batch id—no usernames, comment text, URLs, or cookies. Short seller notes (e.g. “My favorite couch…”) keep the heuristic description.
- Results are cached by SHA-256 of the title in `.private/deepseek-description-cache.json` (mode 0600); reruns reuse cache and don’t call the API again.
- Any API/key/network failure is logged and the sheet falls back to the existing heuristic descriptions; the run continues.
- Example fixed outputs from a live test: `2-Tier Sliding Under-Sink Organizer`, `58-Inch 3D Lighted Christmas Deer, 180 LEDs`, `ELEMUSE Queen Black Extra-Thick Mattress Topper`.

### DeepSeek Brain (briefing + Q&A)

`node src/facebook/cli.js brain --date YYYY-MM-DD [--question "..."] [--refresh]` (or `npm run fb:brain -- ...`) reads the dated run report + auction sheet locally and sends only compact facts to DeepSeek:

- No question → JSON daily briefing: `headline`, `mood`, `summary`, `insights`, `reviewActions`, `nextSteps`, plus the stats and report summary.
- `--question` → JSON answer with `answer`, `keyPoints`, `suggestedActions`.
- Briefings are cached by a hash of the facts + model in `.private/deepseek-brain-<date>.json` (mode 0600); `--refresh` forces a new call. Questions are answered fresh.
- On API key/network failure or no data, it returns a deterministic local briefing/answer (`source: "local-fallback"`, `error` set) so the app stays useful.
- The Brain never modifies rows, winners, bids, cutoffs, or statuses.

## Tests

```sh
npm test
```

135 tests cover:

- Boise time parsing/formatting across MST and MDT, spring DST gaps, the ambiguous fall-back hour, explicit offsets, default 10:00 p.m. cutoff, and the Boise report date.
- Title-first lot extraction (suffixes, ranges, body fallback), comment selection, ties, cutoff boundary, after-cutoff comments, and missing authors.
- `Couldn’t read.` vs `Needs review.` vs `No comments.` separation and non-overlap assertions.
- De-duplication by normalized lot and `verifyDailyRows` failure modes.
- The full 300-post Playwright integration run: 300 rows scraped, 288 lots in the CSV, 12 duplicates skipped, exact status counts, every lot matched against its scenario, out-of-order selection, exact 10:00 p.m. winner, ignored after-cutoff comments, fallback metadata on failed loads, HTTP 404/500/503, unreachable host, empty pages, missing comments markup, plain `<time datetime>`, and summer MDT.
- End-to-end CLI: default 10:00 p.m. cutoff, date-stamped daily file, 12-row sample output, review notes, runtime output, previous-day report preserved with unchanged bytes and mtime, ISO cutoff mapping to Boise date, `--close-in 5m` under a different host `TZ`, help, and argument validation.
- CSV escaping, spreadsheet-formula neutralization, and omission of internal review reasons.
- Facebook timestamp parsing for ISO values, human date labels, weekday prefixes, omitted years, Today/Yesterday, Boise MST/MDT, and ambiguous/invalid labels.
- Per-post closing parsing (`Auction Ends Today 12/26 at 10:30pm (MST)`, relative day words, year inference across New Year, invalid labels), missing-closing review logic, manifest `closes_at` supply, and closing mismatches.
- Feed discovery: group URL normalization, viewport feed-card scanning, truncated `See more` caption expansion, photo URL construction, closing-date filtering, unresolved closings retained, skipped-card counts, and the `fb:discover` CLI.
- Mock Facebook reader via a real Playwright persistent profile: 0700 local profile creation, busy-thread expansion, tooltip timestamp hover, exact-cutoff winner, after-cutoff ignoring, count mismatch, missing/unclear timestamp, missing author, relevance-filter notice, unconfirmed empty comments, failed/unavailable posts, lot mismatch, unrecognized post text, and login/checkpoint aborts.
- Real photo-viewer regression fixture: empty `role="main"` with content in `role="complementary"`, obfuscated decoy text, `Auction Number - Sun191` extraction, relative aria labels (`52 minutes ago`, `about an hour ago`), nested timestamp spans with lingering hover tooltips (verifying stale tooltips do not overwrite later comment times), newest-first ordering, first-line title extraction, and a 10:05 p.m. comment included only because the post states a 10:10 p.m. cutoff.
- Item-description extraction (skipping `Note:` lines and stopping at `Auction Number`), full item descriptions in the test CSV, and the readable per-post console output with auction number, bid, winner/last commenter, short description, cutoff, and status.
- Auction sheet generation: bid parsing from comment text (`30`, `$40`, `I bid 35`), unreadable-bid review rows, short description trimming (60-character cap), natural lot sorting, weekday/date headers (`SUNDAY 12/27`, `WEDNESDAY 12/23`), sheet CSV layout, summary calculations (`no bids`, `needs review`, `sold`, total winning bids, omitted review line when zero), and XLSX structure/styles checked by unzipping the generated workbook (green header, freeze panes, numeric currency bids, winner-link font, status row fills, merged summary rows, XML escaping).
- DeepSeek layer (mocked fetch): batch polishing only long titles, unchanged short seller notes, SHA-256 cache keys with 0600 permissions, cache reuse with zero API calls, API-failure fallback to heuristics, missing-key no-op, fenced JSON parsing, and no-content errors. The live API was also checked manually against Keychain credentials.
- DeepSeek Brain: default date logic (yesterday before 5am Boise), sheet CSV parsing + stats/review reasons, context merging with the run report, local fallback briefing when no report exists, mocked DeepSeek briefing + cache reuse + API-error fallback, question answering with DeepSeek and local fallback.
- Facebook workflow CLI: manual and `--auto` test report + template (auto defaults to 20 posts), auto-discovery from a mock group feed, per-post stated closing in auto results, comparison pass/fail, 10+ post pass-marker gating accepted for 10 and 20 posts, a 300-lot nightly run reporting missing/unexpected lots, could-not-read posts, review rows, and login problems, and zero-post discovery exiting 4.
- Standalone login browser: launch args target the dedicated profile without automation/CDP flags, missing executables fail clearly, and the spawned executable receives the profile URL args.
- Restriction modal dismissal via Escape, and comment timestamps read from Facebook's hidden `aria-describedby` absolute-date text without relying on hover tooltips.
- Automatic end-of-run recheck pass: unresolved Needs review / Couldn’t read rows are re-read with longer waits and more comment expansions (up to 2 passes by default), improved rows are kept, and resolved/unresolved totals are written to the run report (`--recheck-passes`).
- Night Mode LaunchAgent: plist contents (23:05 calendar trigger, 300-second heartbeat, `RunAtLoad`, Boise TZ, XML escaping, app-binary `--run-nightly-cli` invocation), next-run labels, status/timezone alignment, enable/disable lifecycle and markers, bootstrap retry/failure, disable verification, stale-app repair, enable-time grace preservation, scheduled status/log surfacing, and corrupt status handling. The compiled Swift scheduler self-test (`--self-test-scheduler`) checks 23:05 Boise gates, midnight catch-up, enable grace, and terminal states.

## Fallback: testing with a small approved real comments export

If direct Facebook reading needs to be cross-checked against a separate export, this is the fallback input format. No scheduler is needed.

**Preferred format:** a JSON Lines (`.jsonl`) file in gitignored `imports/`, one JSON object per post:

```jsonl
{"post_url":"https://example.invalid/posts/101","lot_number":"14","post_text":"Lot 14 — Vintage Schwinn Bicycle\nLocal pickup in Boise.","load_status":"ok","comments":[{"comment_id":"c1","author":"Maya C.","text":"$60","commented_at":"2026-12-26T21:58:10-07:00","page_order":1},{"comment_id":"c2","author":"Jordan L.","text":"$65","commented_at":"2026-12-26T21:48:02-07:00","page_order":2},{"comment_id":"c3","author":"Sam R.","text":"$75","commented_at":"2026-12-26T22:00:00-07:00","page_order":3},{"comment_id":"c4","author":"Alex P.","text":"$80","commented_at":"2026-12-26T22:03:11-07:00","page_order":4}]}
{"post_url":"https://example.invalid/posts/102","lot_number":"27","post_text":"Lot 27 — Cutting Board","load_status":"ok","comments":[{"author":"Casey M.","text":"$30","commented_at":null,"displayed_time":"a little while ago","page_order":1}]}
{"post_url":"https://example.invalid/posts/103","lot_number":"33","title_hint":"Lot 33 — Antique Lantern","load_status":"failed","error":"HTTP 500","comments":[]}
```

Required fields:

- Post: `post_url` (or a stable anonymized identifier), `lot_number`, `post_text` for readable posts (first line becomes the CSV title), `load_status` (`ok` or `failed`), and `comments`. For failed posts, include `title_hint` if available. Optional: `error`.
- Comment: `author` (display name or pseudonym), `commented_at` as ISO 8601 with an explicit offset (`-07:00`/`-06:00`) or UTC `Z`, or `null` when the time is missing/unclear. When null, include `displayed_time` with the raw label shown on the page (for example `"a little while ago"`). Optional/helpful: `comment_id`, `text`, `page_order` (the order shown on screen, to test out-of-order comments).
- Auction date: tell me which Boise date's 10:00 p.m. cutoff to apply, or include `"auction_date":"YYYY-MM-DD"` per post/file. If only zone-less Boise wall-clock times are available, label them as Boise local rather than silently converting from another zone.

Two CSVs (`posts.csv` and `comments.csv`, joined by `post_url`, with the same fields) are also acceptable if JSONL is awkward.

A useful small export is **10–30 approved posts**, including at least one each of: out-of-order comments, a comment exactly at 10:00 p.m. Boise, a comment after 10:00 p.m., duplicate posts for one lot, a missing/unclear timestamp, a failed/unavailable post, and a post with no comments.

Privacy: include only posts/comments you are approved to share; pseudonymize author names and redact comment text if needed. Do not send passwords, cookies, session tokens, or DMs. Keep the export in `imports/` (gitignored) and local.

## Scope and privacy

- The local demo scraper targets the demo DOM contract (`article.post`, `.post-body`, `.comments`, `.comment`, `.comment-author`, and `time[datetime]` or `time.comment-time`).
- The Facebook reader uses its own semantic extractor in `src/facebook/`. It is read-only, does not automate login, schedules only when you enable Night Mode, and keeps the browser profile, cookies and raw captures on this Mac. After a night finishes, only the completed sheet, rows and totals are uploaded to the shared warehouse for the iPhone app when you connect it (see *iPhone app sync*); use `--no-publish` to skip that upload.
- `.private/` (profile, pass marker, latest test result), `imports/` (manifests, observations), and `output/` (reports) are gitignored. Do not commit them or share the profile folder.

## Project layout

```text
src/time.js                 Boise time parsing, 10:00 p.m. default cutoff, formatting
src/auction.js              Extraction, resolution, de-duplication, verification, CSV
src/auction-sheet.js        Bid parsing, short descriptions, styled XLSX/CSV auction sheet
src/demo-data.js            Deterministic 300-post fake dataset
src/fixture-server.js       Local HTTP server and HTML rendering
src/scraper.js              Demo Playwright extraction (8 workers), fallback metadata, errors
src/demo.js                 Demo CLI, daily report writer, summary/sample output
src/facebook/paths.js       Local private/imports/output paths
src/facebook/profile.js     Dedicated persistent profile, login/checkpoint detection
src/facebook/extract.js     In-page Facebook post/comment snapshot heuristics
src/facebook/reader.js      Read-only Facebook post reader, expansion, tooltip timestamps
src/facebook/time.js        Facebook date/tooltip parsing in Boise time
src/facebook/manifest.js    JSONL manifest and observed-file validation
src/facebook/verification.js Facebook comparison, pass gate, summaries
src/facebook/discover.js    Read-only group-feed auction discovery (auto manifests)
src/facebook/cloud.js       Device connect/publish to Firestore (facebookAuctions) for the iPhone app
src/facebook/cli.js         fb:login, fb:auth, fb:discover, fb:test, fb:check, fb:nightly, fb:connect, fb:publish, fb:brain, fb:nightmode commands
src/facebook/night-mode.js  Daily 11:05 PM LaunchAgent builder, enable/disable/status/repair
test/                       Node unit, mock Facebook reader/workflow, CLI, and Playwright tests
test-support/               Local mock Facebook-style HTML pages for tests (not live Facebook)
```
