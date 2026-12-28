# On Your Left
Exact workout splits, written to your Strava description automatically — so your coach never has to ask.

## What is this?
Label a run **Workout** on Strava and On Your Left appends the lap splits to the activity description:

```
⏱ WORKOUT SPLITS
Warm-up: 16:00 · 2.00 mi · 8:00/mi
1. 400m · 1:12 (4:50/mi)
   ↳ rest 1:30 · 0.12 mi · 12:04/mi
2. 400m · 1:11 (4:46/mi)
...
Cool-down: 9:20 · 1.00 mi · 9:20/mi

8×400m: avg 1:11 · fastest 1:09 · slowest 1:13
— auto-posted by On Your Left
```

- **Distance reps** (200m, 400m, 800m, 1k, mile…) show the lap time.
- **Everything else** — tempo for time, hill sprints, fartlek — shows each lap's time, distance and average mile pace: `1. 20:00 · 3.04 mi · 6:35/mi`.
- Slow laps around the work are labelled warm-up / rest / cool-down.
- Your own description text is preserved; the block is replaced in place on re-runs.

A run counts as a workout when Strava's workout type is **Workout**, or the title contains "workout".

## How it works
Strava webhook → `POST /webhook/strava` → fetch activity + laps → `lib/splits.js` formats → `PUT` the description.
We handle both `create` and `update` events, since the type is usually set after upload. A dashboard (`/profile`) has an on/off switch, a "scan last 14 days" button, and history.

## Limitations
- Strava's API reports lap times in **whole seconds** — no tenths.
- Splits are only as good as the laps on the activity (manual lap presses or a structured workout on the watch).
- Miles for pace; rep distances in metres.

## Stack
React + Vite, Node/Express, PostgreSQL (Supabase), Strava API — deployed on Heroku.

See [SETUP.md](SETUP.md) to run it.
