# Project Pahina
Exact workout splits, written to your Strava description automatically — so your coach never has to ask.

## What is this?
Label a run **Workout** on Strava and Project Pahina adds one line of splits to the activity description (and, optionally, a title):

```
1:12, 1:11, 1:13, 1:12, 1:10, 1:09, 1:11, 1:10
20:00 @ 6:35/mi
30 @ 5:10/mi, 29 @ 5:12/mi, 31 @ 5:08/mi, 30 @ 5:11/mi
```

- The time of each work lap, in order, comma-separated. Under 90 seconds it's bare seconds (`36`, `67`, `84`); from 1:30 it's `m:ss`.
- **Track reps** (a standard distance — 200m, 400m, 800m, 1k, mile…) show **times only**. Turn on the title toggle if you want the shape (`8x400`) in the title.
- **Pace work** — tempo for time, hill sprints, fartlek (non-standard distances), and whole-minute timed reps (a set of 4:00s, 3:00s… even when the distance happens to land on a standard one) — adds **`@ average mile pace`**, since pace is the point.
- **Hills:** on a steep climb (3%+ grade, from the lap's elevation gain) pace is grade-adjusted and labelled — `30 @ 4:05/mi GAP` — so a 5:36 uphill sprint reads as the mile-pace effort it was. Flat and rolling laps stay raw. Strava only reports a lap's climb, not net change, so downhill efforts aren't adjusted.
- **Change from the previous rep (optional, profile toggle):** `36, 37 (↑1s), 1:53, 1:51 (↓2s)` — seconds under a minute, `m:ss` past it; ↑ = the time went up (slower), ↓ = faster, `=` = identical. Only compares matching reps (same standard distance, or similar timed laps), never a tempo against a sprint.
- It's decided **lap by lap**, so one activity can combine everything: `1:12, 1:11, 1:13, 1:12, 20:00 @ 6:35/mi, 30 @ 6:30/mi, 29 @ 6:34/mi`. A single odd lap inside a run of the other kind (a GPS lap at 437m in a set of 400s) takes on its neighbours' style.
- Warm-up, cool-down and recovery laps are left out (many athletes record warm-up/cool-down as separate activities).
- **Title toggle (off by default):** best-effort titles like `3(4x400)`, `2x200, 1x800`, `20min tempo`, `6x30s`, `4x40s hills` (when most of the laps are a 3%+ climb — the same ones shown as `GAP`), `fartlek 1:30-1:45-2x2min-1:45-1:30, 1min off`, `6x2min on/2min off`. The recovery ("off") is read from the recovery laps and only shown when it is clearly planned: consistent and a round time. Only replaces Strava's default titles ("Morning Run") or a title we wrote earlier — never one you typed.
- **Signature (profile toggle, on for new accounts, off for existing ones):** the last line of the description, after a few blank lines: `find your pahina - https://<app>/?ref=strava`. It's kept at the very end even if you add text below it later. Only written in production (an https `FRONTEND_URL`); turning the toggle off removes it the next time the activity is updated.
- Your own description text is preserved. The line has no label, so it's recognised on re-runs by its shape (only times, optional `@ pace/mi`, and commas; lines in the older `400m 1:12 | …` format are recognised too) and replaced in place.

A run counts as a workout when Strava's workout type is **Workout**, or the title contains "workout".

## How it works
Strava webhook → `POST /webhook/strava` → fetch activity + laps → `lib/splits.ts` formats → `PUT` the description.
We handle both `create` and `update` events, since the type is usually set after upload. A dashboard (`/profile`) has an on/off switch, a "scan last 14 days" button, and history.

## Privacy
Strava tokens are stored encrypted. Users can disconnect and delete all their data from the profile page, which also revokes the app's access on Strava.

## Limitations
- Strava's API reports lap times in **whole seconds** — no tenths.
- Splits are only as good as the laps on the activity (manual lap presses or a structured workout on the watch).
- Miles for pace; rep distances in metres.

## Stack
React + Vite, Node/Express, PostgreSQL (Supabase), Strava API — deployed on Heroku.

See [SETUP.md](SETUP.md) to run it.

## Tuning
`npm run strava:laps -- <activity_id>` (in `backend/`) prints an activity's laps as the app sees them — pace, climb, grade, GAP, work/recovery classification, and, for reps hit a bit early or late, a time calibrated from the GPS distance stream — and the exact line and title it would write, without changing anything.
