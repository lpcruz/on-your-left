# Project Pahina
Exact workout splits, written to your Strava description automatically — so your coach never has to ask.

## What is this?
Label a run **Workout** on Strava and Project Pahina adds one line of splits to the activity description (and, optionally, a title):

```
1:12, 1:11, 1:13, 1:12, 1:10, 1:09, 1:11, 1:10
20:00 @ 6:35/mi
30 @ 5:10/mi, 29 @ 5:12/mi, 31 @ 5:08/mi, 30 @ 5:11/mi
```

- The time of each work lap, in order, comma-separated. Under a minute it's bare seconds (`36`); otherwise `m:ss`.
- **Track workouts** (most laps are a standard rep distance — 200m, 400m, 800m, 1k, mile…) show **times only**. Turn on the title toggle if you want the shape (`8x400`) in the title.
- **Pace workouts** — tempo for time, hill sprints, fartlek (mostly non-standard distances) — add **`@ average mile pace`** to every lap, since pace is the point. The call is made per workout, not per lap.
- Warm-up, cool-down and recovery laps are left out (many athletes record warm-up/cool-down as separate activities).
- **Title toggle (off by default):** best-effort titles like `3(4x400)`, `2x200, 1x800`, `20min tempo`, `6x30s`. Only replaces Strava's default titles ("Morning Run") or a title we wrote earlier — never one you typed.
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
