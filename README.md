# Liftbook

Offline-first workout log that counts **hard sets per muscle per week**. Plain HTML and JavaScript (ES modules), no build step. Data is stored in the browser; an account is optional and only needed for sync.

Live: https://ram15x.github.io/liftbook/ (install from the browser menu with "Add to Home screen").

## Features

- **Train:** log one exercise at a time. Sets are pre-filled from the last session, saved on tick and grouped into one day. A rest timer starts on each tick, and a new estimated-1RM best is flagged. Planned exercises from the weekly split show as a checklist; entries can be edited or deleted later.
- **Gyms and equipment:** one profile per gym with the equipment types it has. The exercise list shows what that gym can do. Free-weight lifts keep one strength trend across gyms; machine and cable lifts are tracked per gym.
- **Food:** log by photo (a vision model estimates items, grams and macros), by text description, by barcode (Open Food Facts) or by hand. AI results open in an editable review where changing grams rescales the macros and items whose calories contradict their macros are flagged. Foods can be saved for reuse.
- **Progress:** a rotatable 3D body (2D fallback) coloured by weekly sets per muscle, with per-muscle detail; volume bars, estimated-1RM trend per lift, body-weight trend, and totals for a day, week, month, year or all time.
- **Plan:** workout split and weekly schedule (presets or custom). Daily calorie and macro targets are computed in code (Mifflin-St Jeor, activity multiplier, goal adjustment, protein per kg), with an optional AI-suggested day of meals.
- **Coach (optional AI):** a "muscle check" computed in code (last trained, this week, 4-week average, recovery flags). Questions send those computed facts to the model. Suggested exercises must be ids from the user's own library, and answers are shown as escaped text marked AI. An exercise or food missing from the library can be identified by the model and reviewed before it is added.
- **Accounts and sync (optional):** sign up with username, email and password. Data is stored locally first and syncs in the background per record (last write wins, deletions kept as tombstones). AI keys, the active gym and the active session never leave the device.
- **Feedback:** signed-in users can send a bug, idea or note from More. It goes to an insert-only `feedback` table that users cannot read back. Attached: app build, tab, screen size, browser user-agent text (first 160 characters) and username.
- **Data:** IndexedDB (separate tables for sessions, exercises, meals, weights and foods). JSON backup and restore, CSV export for workouts and food.

## Tech stack

- **App:** HTML, CSS and JavaScript ES modules; installable PWA with a network-first service worker and offline fallback.
- **Storage:** IndexedDB.
- **3D body:** trimmed three.js build in `vendor/` (MIT, built once with esbuild from three r187); the figure is described as data in `body3d-spec.js`.
- **Optional services:** Supabase (Auth, Postgres, row-level security) for sync and feedback; OpenRouter or Groq for AI; Open Food Facts for barcodes.
- **Fonts:** Barlow and Barlow Condensed (SIL OFL), vendored in `fonts/`, so nothing loads from a CDN.
- **Tests:** `node:test` and `puppeteer-core`.

## Run

ES modules need a web server (opening `index.html` as a file will not work):

```bash
python -m http.server 8000      # then open http://localhost:8000
```

On a phone the app has to be served over HTTPS (this repo deploys to GitHub Pages).

### AI (optional)

More → AI features: choose OpenRouter or Groq, paste a key and pick a model (an image-capable model for photos, any text model for descriptions and meal plans). Keys are stored per provider on the device and left out of backups. Photos and text go to the provider and whichever backend serves the model; some free models may log prompts. Manual food entry, barcode lookup, targets, workouts and progress work without a key.

### Supabase (optional)

Fill in `config.js` and run `supabase/schema.sql`; steps are in `supabase/README.md`. With `config.js` empty the app is local only.

## How it works

- **Volume:** a set counts if it has at least one rep and is not a warm-up, and it counts toward the exercise's primary muscle. With the secondary-muscle option on, each secondary muscle gets half a set (a convention, not a measurement). Muscle assignments are editable only by creating a new exercise.
- **Body map levels** compare weekly sets with a guide range (default 10 to 20, editable): none, low (under half the range), below, in range, above. A single session is judged against half the weekly range. Month, year and all-time views are weekly averages and never reach back before the first workout.
- **Strength direction** uses the estimated-1RM trend on lifts whose primary muscle it is. It needs a lift logged in 3 or more sessions over at least 2 weeks within the last 12 weeks; changes within 2% a month count as steady. These cut-offs are rules of thumb.
- **Balance notes** appear only when one of chest/back, quads/hamstrings or biceps/triceps gets under 60% of the other's weekly sets and the larger side has at least 4 sets a week. They are prompts to check.
- The app cannot see form, effort, recovery or injuries, and it never calls a muscle weak in absolute terms.
- **Sync trade-off:** sign-in by username needs a public RPC (`email_for_username`) that returns the email for a username. That suits a small friends-only app, not a public product.

## Tests

```bash
npm i puppeteer-core            # only needed for the browser tests
node --test tests/*.test.mjs    # 71 unit tests: week math, volume, targets, trends, gyms, totals, coach, 3D spec, sync merge rules
# with the app served on http://localhost:8765 (python -m http.server 8765):
node tests/e2e.mjs              # full phone-size walkthrough
node tests/hunt.mjs             # 44 robustness checks: corrupt backups and rows, 2000 workouts plus 3000 meals, three time zones, offline reload, two tabs, 320px screen, hostile input
node tests/coach-e2e.mjs        # 36 checks: AI coach, Groq/OpenRouter, lookups (mocked)
node tests/b3-e2e.mjs           # 30 checks: 3D body
node tests/sync-e2e.mjs         # 39 checks: accounts, sync and feedback against a fake Supabase
```

Browser tests expect Chrome at `/usr/bin/google-chrome`, and a few use a sample photo path; edit the top of each script for your machine. OpenRouter, Groq, Open Food Facts and Supabase are mocked in the tests. The model list, barcode lookup and an invalid-key response were checked once from a real browser, but no real photo has been run through a real model, so the accuracy of photo estimates is unmeasured.

## Limitations

- The body is a simplified illustration: 11 muscle groups, no separate muscle heads.
- Tested in desktop Chrome emulating a 390px phone and with software WebGL. Install behaviour on iOS and Android, the on-screen keyboard, camera photo picker, camera barcode scanning and real phone GPUs are unverified. Camera barcode scanning needs the browser `BarcodeDetector`, which some browsers (notably iOS Safari) lack; typing the number always works.
- Photo portion size is the weak point: a model can name foods well and still guess grams badly. Mixed Indian dishes are the hardest case. Treat calories as approximate.
- Open Food Facts is crowdsourced; some products are missing or wrong, and many Indian packaged foods lack nutrition data.
- Diet targets are formula estimates, often a few hundred kcal off for one person; adjust after 2 to 3 weeks of weight trend. General information only, not medical advice, and not for eating disorders, pregnancy or medical conditions without a professional.
- Without an account the app is one device only (move phones with backup and restore). With an account, editing the same record offline on two devices keeps only the later edit.
- Safari can clear site data for sites unused for a while (an installed home-screen app is treated differently); export a backup now and then.
- Each save rewrites every table in one transaction: atomic and fast at personal scale, not suited to tens of thousands of rows.
- The weekly range is a guide, not a rule; the app does not know how close to failure sets were, or recovery, age and experience.
