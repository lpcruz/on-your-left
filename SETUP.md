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
npm run db:setup     # prints schema.sql for the Supabase SQL editor, then verifies tables
```
The "show change from previous rep" setting needs one column — run `ALTER TABLE users ADD COLUMN IF NOT EXISTS show_changes BOOLEAN NOT NULL DEFAULT false;` (it's at the bottom of `schema.sql`). Until you do, the app works as before and that toggle just won't save.
The "fix reps I lapped late" setting needs one more: `ALTER TABLE users ADD COLUMN IF NOT EXISTS calibrate_reps BOOLEAN NOT NULL DEFAULT false;`.

Upgrading the old crowd tracker? Also run `backend/src/db/migrations/002_from_crowd_tracker.sql` (drops the old tables).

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
| POST | `/api/report` | file a GitHub issue from the in-app form |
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
