# Liftbook: product notes

Status: v2 built (training, food, progress, diet plan). Sections marked **YOU** need your real data, not mine.

## Problem

One user (you) tracks workouts in his head and forgets sets. He tried Hevy for a few weeks and stopped. **YOU: write down in one sentence why you stopped.** That reason is the most valuable fact in this document, because it is the retention problem a new app has to beat.

## User

Primary: you, a lifter in Chennai who wants one place for lifting and, later, food. Secondary: none yet. Do not invent personas. Interview 3–5 gym friends and record what they actually use and why they quit. **YOU: fill after interviews.**

## What exists already (checked, not guessed)

Strong, Hevy, Jefit, Boostcamp and Fitbod are the main workout loggers. Free tiers and which per-muscle views are paid differ by source and change often, so re-check pricing pages before you claim a gap in a presentation. MyFitnessPal is the incumbent for food; complaints about its paywalled barcode scanner and unreliable crowdsourced entries are common in review sites, though what I found was a small sample.

## Hypothesis to test, not assume

A logger that is **faster to use mid-set** and shows **weekly sets per muscle for free** is worth switching to for a lifter who has quit another app. This could be wrong: the real reason people quit may be motivation, not features.

## V1 scope and why

1. Log sets fast (the thing you'll do every session).
2. Weekly sets per muscle (your stated need: volume).
3. Split and schedule (your stated need: split).

Cut from v1: food, barcode, charts, sync, social. Reason: each one needs either licensed data (food) or hosting (sync), and a logger nobody opens is not helped by more features.

## Success metrics (decide before you start, so you cannot move the goalposts)

- **Adoption:** sessions logged in 8 weeks ÷ sessions you actually trained. Target: **YOU choose**, for example 80%.
- **Retention:** still logging in week 8 (yes/no). This is what Hevy failed.
- **Speed:** seconds to log one set. Time it on 10 sets.
- **Guardrail:** exports taken (data safety) and any lost-data incident (should be zero).

## Non-goals

No coaching advice, no auto-generated programs, no medical claims. Volume ranges are shown as a guide with the caveats in the README.

## What v2 added and the risks it carries

- Food by photo / text / barcode / manual. Risk: portion estimates are unreliable, so the product's honesty depends on the editable review step. **Measure it:** for one week, weigh your food on a scale and compare with the photo estimate. Record the error. That number is your product's real accuracy and the best data point in a portfolio write-up.
- Diet targets in code, meal ideas from a model. Decision: the model never computes targets, because arithmetic and health numbers should be deterministic and testable.
- Local database, no accounts. Trade-off: zero signup friction and full privacy, but no sync and no way to recover data if the browser clears it.

## Roadmap, in order of risk

1. **Use v1 for 8 weeks.** Keep a log of friction (each annoying moment: what, when). That log is your user research.
2. **Food, next steps.** Resolved in v2 by using a model and Open Food Facts instead of a bundled database. Still open for any bundled data: the Indian food composition table (IFCT 2017, 528 key foods) is mostly raw-form values, so cooked dishes need recipe-level data; the licence of every data source must be checked (the IFCT website repo changed to AGPL-3.0 in 2025; Open Food Facts is ODbL, which has attribution and share-alike terms). Decide whether to hand-enter your 30 most-eaten foods first. That is more honest than a big database you do not trust.
3. **Strength progress charts**, **plate calculator**, **PWA sync** only if the friction log asks for them.

## Open questions

- Is a rest timer used at all, or noise? (check in week 4)
- Do you trust the ½-set credit, or want direct sets only?
- Is the 10–20 band helping or just making you chase a number?
