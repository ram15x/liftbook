# Liftbook

A free, offline-first workout log that counts **hard sets per muscle per week**. No build step: plain HTML + JS, data lives in your browser. An account is optional and only needed to back up or sync across devices.

Live: https://ram15x.github.io/liftbook/ (install it from your browser's menu with "Add to Home screen").

## What it does

- **Train:** log **one exercise at a time**, right after you do it. Sets are pre-filled from your last session (edit what changed), saved the moment you tap Save, and grouped into one day. Today's planned exercises from your split show as a checklist. Rest timer, edit or delete any entry later, and a notice when a lift hits a new estimated-1RM best.
- **Gyms and equipment:** make a profile per gym and tick the equipment types it has (leg press, cable machine and so on; brand does not matter). The exercise list shows only what that gym can do ("show all" is one tap). Free-weight lifts keep their strength trend across gyms; machine and cable lifts are tracked per gym because their weights are not comparable.
- **Food:** log by **photo** (a vision model lists items with estimated grams and macros), by **describing** a meal in text, by **barcode** (Open Food Facts; type the number, or scan on browsers that support it), or **by hand** with no key at all. Every AI result opens in an editable review: change grams and the macros rescale, items whose calories contradict their macros are flagged. Foods you add are saved for one-tap reuse.
- **Progress:**
  - **Map:** a front/back body (stylised 2D, hologram look) coloured by sets per week for the scope you pick: latest session, this week, last 4 weeks, last 12 months, or all time. Month, year and all-time are averages per week and never reach back before your first workout. Tap a muscle (or its name in the list) to zoom in and see sets, last trained, your most-used lifts for it, a 12-week mini history, and a cautious read on volume, strength direction and balance.
  - **Volume** (bars per muscle against your range), **Strength** (estimated-1RM trend per lift) and **Weight** (7-day average and kg/week rate).
- **Plan:** workout split and weekly schedule (presets or your own), plus a **diet plan**: daily calorie and macro targets computed in code (Mifflin-St Jeor, activity multiplier, goal adjustment, protein per kg), and an optional AI-suggested day of meals you can log in one tap.
- **Data:** stored in an **IndexedDB database** (separate tables for sessions, exercises, meals, weights, foods), migrated automatically from v1. Backup/restore JSON, CSV export for workouts and food.

## AI setup

More → AI features (optional, collapsed by default): paste an OpenRouter key, tap "Load model list", pick a model that supports images for photos (free ones exist, quality varies) and any text model for descriptions and meal plans. "Test connection" checks the key. The key stays on the device, goes only to OpenRouter, and is left out of backups. Photos and text go to OpenRouter and whichever provider serves the model, and some free models may log prompts, so check OpenRouter's privacy settings.

Manual food entry, barcode lookup, targets, workouts and progress all work without a key.

## Run it

ES modules need a web server (opening `index.html` as a file will not work):

```bash
python -m http.server 8000      # then open http://localhost:8000
```

On a phone it has to be served over HTTPS (this repo deploys to GitHub Pages), then "Add to Home Screen".

## Tests

```bash
npm i puppeteer-core            # only needed for the browser tests
node --test tests/*.test.mjs    # 71 unit tests: week math, volume, targets, trends, gyms, totals, coach, 3D spec, sync merge rules
# with the app served on http://localhost:8765 (python -m http.server 8765):
node tests/e2e.mjs              # full phone-size walkthrough
node tests/hunt.mjs             # 44 robustness checks (overflow at 320px, hostile input, restore, ...)
node tests/coach-e2e.mjs        # 36 checks: AI coach, Groq/OpenRouter, lookups (mocked)
node tests/b3-e2e.mjs           # 30 checks: 3D body
node tests/sync-e2e.mjs         # 39 checks: accounts and sync against a fake Supabase
```

Browser tests expect Chrome at `/usr/bin/google-chrome` and a few use a sample photo path; edit the top of each script for your machine.

The end-to-end tests drive the app in headless Chrome at phone size and check: logging and volume, IndexedDB contents and reload persistence, migration from v1 data, the AI settings flow, photo/describe/barcode/manual/saved-food logging, grams rescaling, hostile model output rendered as text, rate-limit errors, diet targets and plan, charts, backup without the API key, restore and bad-file rejection, no sideways overflow on any screen.

**What the test does not prove:** OpenRouter and Open Food Facts are mocked in it. Separately, from a real Chrome on a neutral origin I confirmed both services accept browser requests and return the shapes the app expects (model list; barcode lookup; an invalid-key POST returned a readable 401). I have **not** run a real photo through a real model, so how accurate the estimates are is unmeasured.

## How the body map decides

- **Colour levels** compare sets per week with your guide range (default 10-20, editable in More): none, low (under half the range), below, in range, above. A single session is judged against half the weekly range, assuming about two sessions per muscle a week.
- **Strength direction** uses the estimated 1RM trend on lifts whose primary muscle it is. It needs a lift logged in 3+ sessions over at least 2 weeks within the last 12 weeks; changes within +-2% a month are called steady. Those cut-offs are rules of thumb I chose, not established standards, and e1RM moves several percent between sessions on its own.
- **Balance notes** appear only when one of chest/back, quads/hamstrings, biceps/triceps gets under 60% of the other's weekly sets and the larger side has at least 4 sets a week. They are prompts to check, not instructions.
- It cannot see form, effort, recovery or injuries, and it never says a muscle is "weak" in absolute terms, because that would need comparison data the app does not have.

## How volume is counted

A set counts if it has at least one rep and is not marked warm-up. Each set counts toward the exercise's **primary** muscle. With the secondary-muscle option on, each secondary muscle gets half a set. That ½ is a convention, not a measurement. Muscle assignments are the usual textbook ones and are editable only by creating a new exercise (v1).

The 10–20 range is a guide, not a rule. Research on weekly sets and muscle growth shows a dose-response trend, and one review suggests roughly 12–20 sets per muscle for young trained men, but those are averages across studies with different methods. The app does not know how close to failure your sets were, your recovery, or your age and experience.

## Known limits

- **The body is a simplified illustration**, not an anatomy atlas: 11 muscle groups, no separate muscle heads (for example, no front/side/rear delts). Splitting them needs a per-exercise mapping I would be guessing at.
- **Not tested on a real phone.** Tested in desktop Chrome emulating a 390px phone. Install behaviour on iOS and Android, the on-screen keyboard, the camera photo picker and camera barcode scanning are unverified. Barcode camera scanning needs the browser `BarcodeDetector`, which some browsers (notably iOS Safari) lack; typing the number always works.
- **Photo portion size is the weak link.** A model can name foods well and still guess grams badly, so always check the grams. Mixed Indian dishes (curries, biryani) are the hardest case. Treat calories as approximate, not as a measurement.
- **Open Food Facts** is crowdsourced, so some products are missing or have wrong numbers, and many Indian packaged foods lack nutrition data.
- **Diet targets are formula estimates**, often a few hundred kcal off for one person. The weight trend is the real feedback: adjust after 2-3 weeks. This is general information, not medical advice. Do not use it for eating disorders, pregnancy or medical conditions without a professional.
- **Sync needs an account.** Without one the app is one device only, and moving phones means backup, then restore. With an account, records sync per record and the last save wins, so editing the same record offline on two devices keeps only the later edit.
- **Safari can clear site data** for sites unused for a while (an installed home-screen app is treated differently). Export a backup now and then.
- Each save rewrites every table in one transaction. That is atomic and fast at personal scale; it would not suit tens of thousands of rows.

## Robustness checks (bug hunt)

`node tests/hunt.mjs` tries to break the app: corrupt backups and corrupt database rows, 2000 workouts plus 3000 meals, three time zones, offline reload, two tabs open at once, a 320px screen, junk numbers and hostile names.

What it found and what changed:
- A backup with broken sets or entries could pass the file check and crash the app. All loaded data now goes through `sanitize()`; unreadable rows are skipped and counted ("Skipped N unreadable rows").
- Two tabs open at once: the stale tab could erase the other tab's workouts. Tabs now reload from the database when another tab has saved.
- The set logger accepted `1e999`, negative or text values. Reps must be 1 to 100 and weight 0 to 1000.
- Editing a meal with 0 g could produce NaN.
- The service worker was cache-first, so updates would never reach your friends. It is now network-first with the cache as the offline fallback.

Not covered: real phones, real keyboards, real camera. Those need a person.

## v4 usability pass

- Train: a Mon–Sun strip shows which days you trained, plus "your usual" exercises (most used in the last 60 days, available in this gym) for one-tap logging.
- Logger: +/− buttons (2.5 kg or 5 lb, and 1 rep) adjust the set you last tapped, so you rarely need the keyboard. Values are checked when you save.
- History: cards are named by the muscles trained and use readable dates.
- Map: the time scope and the front/back flip share one row, so the body is higher on the screen.

## Desktop layout (screens 1000px and wider)

- Sidebar navigation replaces the bottom tabs. Train, Food, Progress and Plan use two columns; History and Volume use a card grid; the body map keeps the figure on the left with the muscle list and detail on the right.
- Keyboard: `1`-`5` switch sections, `L` opens the exercise picker, `Esc` closes a sheet. In the logger, `Enter` moves between fields (and adds a set after the last), `Ctrl/Cmd+Enter` saves.
- Phone layout is unchanged below 1000px. `node tests/hunt.mjs` checks both.

## v5: inline logging and totals
- **Train > Workout** logs directly: tap "+ Add exercise", type weight and reps per set, tick ✓ to save. Only ticked sets are stored; unticked drafts disappear on reload. Rows are pre-filled from your last session of that exercise.
- Ticking a set starts the rest timer (Settings > Auto rest, default 90 s) and flags a new estimated-1RM best.
- **Progress > Totals** gives sessions, training days, working sets, reps, volume, best e1RM, food and body-weight summaries for a day, week, month, year or all time, with prev/next navigation.
- The **Plan tab is gone**: the weekly split lives under Train > Program, calorie and protein targets under Food > Targets.
- History is paginated (40 workouts at a time).
- Keyboard (desktop): 1–4 switch tabs, L opens the exercise picker, Enter moves between inline fields and ticks the row.

## v6: look and motion
- Fonts (Barlow, Barlow Condensed, SIL OFL) are vendored in `fonts/`, so nothing loads from a CDN and the app works offline.
- Splash loader (barbell plates loading, one quote) shows on cold start for about 1.3 s; shorter with reduced motion; never longer than 5 s. Skipped under automated tests.
- Motion: view enter on tab change, count-up on Totals numbers, press and hover states, card entrance, skeleton class for AI loading. `prefers-reduced-motion` turns it all off.
- Quotes are original, in `quotes.js`; the Train screen shows one per day when nothing is logged.

## v7: AI Coach, Groq or OpenRouter
- **Providers:** More > AI lets you pick Groq or OpenRouter. Keys are stored per provider on the device and left out of backups. Groq's browser CORS was checked from a real browser; everything else about both APIs is covered by mocks in the tests, not by live calls.
- **Coach tab (Ram):** the "Muscle check" (last trained, this week, 4-week average, flags like "still recovering") is computed in code, with no AI. Questions (today's plan, week review, diet check, compare two exercises, free question) send those computed facts to the model with a blunt, facts-only system prompt. Plan picks must be exercise ids from your own library; anything else is dropped. Answers are escaped text and marked AI.
- **Exercise search:** type a machine name in the picker; if the library lacks it, "Ask AI to identify" proposes name, muscles and equipment. You review and can edit before it is added. If the model is not sure it says so and nothing is created.
- **Food search:** type a food in Add food and tap "Ask AI to estimate"; it goes through the same review screen as photos.
- **Personas:** `coach.js` holds them. Adding a coach means adding one entry and drawing its avatar.
- **Limits:** model answers can be wrong. The app checks structure (ids, muscle names, number ranges), not truth.

## v8: 3D hologram body
- **Progress > Map** now opens a rotatable 3D body by default. Drag (or arrow keys) to rotate, wheel or pinch (or +/-) to zoom, tap a muscle to select it: the camera turns to that side and zooms in, and the others dim. Front/Back/Left/Right buttons, a Spin toggle and a 2D button sit under it. Double-tap or key 0 resets.
- **Colours** use the same five levels as the list and the 2D body, from your own logged sets.
- **How it is built:** `body3d-spec.js` describes the figure as ellipsoids (pure data, unit-tested). `body3d.js` renders it with a trimmed three.js build in `vendor/three.min.js` (MIT, built once with esbuild from three r187; no build step for the app). One WebGL canvas is kept for the session and moved between renders.
- **Fallbacks:** no WebGL, a failed load or a lost graphics context all drop back to the 2D body with a message. The choice (2D/3D) is remembered.
- **Honest limits:** it is a stylised mannequin made of primitives, not an anatomical model. Muscle regions are "where a lifter would point", not exact. Tested with software WebGL in headless Chrome, not on a real phone GPU. A sculpted model would look much better; that needs a licensed mesh asset.
- On touch screens the canvas leaves vertical swipes to the page (so you can scroll past it) and rotates on horizontal drags.

## v9: accounts and cloud sync (Supabase)

Optional. Without `config.js` filled in the app behaves exactly as before (local only).

- Sign up with username + email + password; sign in with username or email. Data stays on the device first (IndexedDB) and syncs in the background; it works offline and uploads when back online.
- Sync is per record, last writer wins, with tombstones for deletions. AI keys, the active gym and the active session never leave the device.
- Row-level security: each user only reads and writes their own rows. Setup: see `supabase/README.md` and `supabase/schema.sql`.
- Trade-off, stated plainly: sign-in by username needs a public RPC (`email_for_username`) that returns the email for a username, so anyone can look up a username's email. Fine for a small friends-only app; not for a public product.
- Tests: `tests/sync.test.mjs` (pure merge rules) and `tests/sync-e2e.mjs` (fake Supabase server: sign-up, sign-in, two devices, offline, expired token, rate limit, account switch, password recovery, account deletion). These prove the client; the real project gets its own check.

## v10: Forge theme
- New look: dark steel with a heat-orange accent, knurled header and tabs with icons, gradient primary buttons, a plate-clank animation when you tick a set, a rest pill that fills and turns hot in the last 10 seconds, bars that grow on screen entry, and a gold plate burst on a new PR. Everything respects `prefers-reduced-motion`.
- Icons and manifest were redrawn to match.

## v11: touch and contrast pass
- An automated audit (tap-target size, contrast, overflow) drove fixes: 44 px minimum targets on touch screens, higher-contrast links, dark ink on the orange buttons. No horizontal overflow down to 320 px.

## v12: in-app feedback
- Signed-in users can send a bug, idea or "liked this" note from More. It goes to an insert-only `feedback` table in Supabase (users cannot read it back). Only the app build, tab, screen size, browser user-agent text (first 160 characters) and user name are attached.
- The service worker now revalidates files on every load, so a deploy reaches phones on the next open instead of up to ten minutes later.

## v13: less clutter
- **Train** shows only Workout and History. The weekly plan moved to More → Weekly plan. The rest timer is folded away and the first-run screen has a three-step "Start here" card.
- **More** is grouped: account, preferences (unit, rest timer), gym setup, then collapsed Extras: Fine-tuning, AI features (optional) and Backup and reset. Open/closed state is remembered while the app is open.
- **Coach:** "Compare two exercises" is collapsed. **Progress** tabs are Summary, Muscles, Volume, Strength, Body.
- Plainer wording for "secondary muscles" and "guide range".
