# Project Pahina — Setup

## 1. Strava app
Create an API app at https://www.strava.com/settings/api. Set the **Authorization Callback Domain** to your host
(`localhost` for dev). Scopes requested at login: `read, activity:read_all, activity:write`.

## 2. Environment
```bash
cp backend/.env.example backend/.env   # fill in Supabase + Strava values
```

## 3. Database
```bash
npm install && npm install --prefix backend && npm install --prefix frontend
```
The schema lives in `backend/migrations/` as numbered SQL files (`001_baseline.sql`, …). They are applied automatically
on every Heroku deploy (the `release:` line in the `Procfile`, before the new version goes live; if one fails the release
is aborted and the old version keeps running). CI also applies them to an empty Postgres on every PR.

- **Set `DATABASE_URL` on Heroku** to Supabase's *Session pooler* connection string (Project → Connect → Session pooler,
  port 5432). Heroku can't reach Supabase's direct host (IPv6 only), and the transaction pooler (6543) doesn't support
  the advisory lock the runner uses. Without `DATABASE_URL` the release step warns and skips, so nothing breaks, but the
  database won't change.
- **Set `DATABASE_CA_CERT`** to the contents of Supabase's CA certificate (Project Settings → Database → SSL
  Configuration → download the certificate, then paste the whole `-----BEGIN CERTIFICATE-----…` text as the config var).
  The connection is always verified; without the certificate the release step warns and skips.
- **Changing the schema:** add the next file (`backend/migrations/002_what_it_does.sql`) in your PR, written to be safe to
  re-run (`ADD COLUMN IF NOT EXISTS`, …). Never edit a migration that's been merged.
- **First setup or local dev:** put `DATABASE_URL` in `backend/.env` and run `npm run db:migrate`.

The older `backend/src/db/migrations/002_from_crowd_tracker.sql` (drops the pre-splits tables) is deliberately not part of
this and still has to be run by hand, once, if you're upgrading the old crowd tracker.

## 4. Run
```bash
npm run dev          # API on :3001, frontend on :5173
npm test --prefix backend
```

## 5. Webhook (production only — needs a public URL)
Deploy first (Strava verifies the callback when you subscribe), then:
```bash
npm run strava:subscribe -- create https://YOUR-APP.herokuapp.com/webhook/strava
npm run strava:subscribe -- list
```
Heroku config vars: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`,
`STRAVA_WEBHOOK_VERIFY_TOKEN`, `JWT_SECRET` (required in production — the server refuses to start without it), `TOKEN_ENCRYPTION_KEY`, `API_BASE` and `FRONTEND_URL` (both the app's public URL), `NODE_ENV=production`.

**In-app "Report an issue" (optional).** To have the form file issues on this repo's Issues tab, create a fine-grained
personal access token (GitHub → Settings → Developer settings) limited to this repository with **Issues: Read and write**,
and set it as the `GITHUB_ISSUES_TOKEN` config var (optionally `GITHUB_REPO=owner/name`). Issues show as authored by the
token's owner, and the repo is public so they are too. Without the token the form falls back to a pre-filled GitHub link.
The issues are labelled `in-app` plus `bug`, `enhancement` or `question`; create those labels in the repo first.

**Admin page (`/admin`).** Set `ADMIN_ATHLETE_IDS` to your Strava athlete id (comma-separated for several; it's the number in
your Strava profile URL, `strava.com/athletes/<id>`). Only those accounts see an **Admin** item in the user menu and can load
the page; everyone else gets a 404. It shows seats used, signups, workouts processed, active athletes, feature adoption and
failed attempts (counts, a 7-day-over-7-day change, and 30-day bars). Counts and dates only, never splits, titles or names.
`SEAT_CAP` (default 10) sets the seat total shown.

**Seats and invites.** New sign-ups close automatically once `SEAT_CAP` accounts exist (default 10, matching Strava's limit for
new apps): the home page swaps the Connect button for "seats are taken", and a newcomer who still gets as far as Strava is turned
away and their Strava access revoked straight away, so they don't use a seat on Strava's side either. People who already have an
account can always sign back in. To go invite-only, set `INVITE_CODE` (any secret string) and send approved people
`https://<your-app>/?invite=<code>`; without it the Connect button is hidden. The code ignores letter case. Change it to stop old links working. Leave it
unset for open sign-up. A browser that used a valid link, or has signed in before, is remembered, so returning users don't need
the link again (on a new device they do).

**Catching runs labelled "Workout" after upload (free, no add-on).** Strava's webhook only fires when an activity's title, type
or privacy changes, so setting the run's workout-type dropdown to Workout later sends nothing. A GitHub Actions workflow
(`.github/workflows/poll.yml`) therefore calls `POST /internal/poll` every 30 minutes, and the app writes any recent workout it
hasn't written yet. Setup: pick a random string, set it as the `CRON_SECRET` config var on Heroku, and add two repo secrets
under Settings → Secrets and variables → Actions: `CRON_SECRET` (the same string) and `APP_URL` (the app's address, no trailing
slash). Without them the workflow does nothing and the endpoint answers 404. It uses one Strava list request per athlete per
run (about 480 a day for 10 athletes), plus a fetch for each new workout. Scheduled runs can start a few minutes late, and
GitHub pauses them if the repo has no activity for 60 days.

Strava only delivers webhook events for athletes who've authorized your app, and new apps are limited to a single
athlete until Strava approves a higher limit — fine for personal use.

## Privacy and data
- Strava access/refresh tokens are encrypted at rest (AES-256-GCM) when `TOKEN_ENCRYPTION_KEY` is set. Generate it with
  `openssl rand -base64 32` and keep a copy somewhere safe — if it's lost, users simply have to sign in again.
- Rows written before encryption existed still work; they're encrypted the next time the token refreshes, when the user
  signs in again, or all at once with `npm run db:encrypt-tokens` (needs the Supabase vars and the key).
- **Disconnect & delete my data** (profile page / avatar menu) revokes the app's access on Strava and deletes the user and
  their history. **Sign out** only ends the session.

## API
| Method | Endpoint | |
|---|---|---|
| GET | `/api/workouts` | recent workouts we've written |
| POST | `/api/workouts/sync` | scan last 14 days |
| GET | `/api/workouts/:id/preview` | build text, write nothing |
| POST | `/api/workouts/:id/apply` | build and write now |
| GET | `/api/admin/stats` | usage numbers (admins only) |
| POST | `/internal/poll` | scheduled check for new workouts (secret required) |
| POST | `/api/report` | file a GitHub issue from the in-app form |
| GET | `/auth/status` | `{ full, inviteOnly }` for the home page (public) |
| GET/POST | `/webhook/strava` | Strava verification / events |

## Layout
```
backend/src/lib/splits.ts        lap → text rules (pure, tested)
backend/src/workouts/process.ts  fetch activity, write description, record
backend/src/routes/              auth, api, webhook
frontend/src/pages/              Home (landing), ProfilePage (dashboard)
```

## Security scanning
Runs automatically on every PR and on `main` (all free for a public repo):
- **CodeQL** (`security-extended` queries) and **Semgrep** (OSS rulesets) in GitHub Actions — Semgrep fails the check on findings
- **Dependabot** alerts, security updates and weekly version PRs
- **Secret scanning** with push protection

Run Semgrep locally: `pipx install semgrep`, then
`semgrep scan --config p/javascript --config p/nodejs --config p/expressjs --config p/react --config p/jwt --config p/secrets backend/src frontend/src`
and `npm audit --omit=dev` in `backend/` and `frontend/`.
