/**
 * Manage the Strava webhook subscription (one per Strava app).
 *
 *   npm run strava:subscribe -- create https://your-app.herokuapp.com/webhook/strava
 *   npm run strava:subscribe -- list
 *   npm run strava:subscribe -- delete <subscription_id>
 *
 * Needs STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET (and optionally
 * STRAVA_WEBHOOK_VERIFY_TOKEN) in the environment. The callback must already
 * be deployed — Strava calls it to verify before creating the subscription.
 */
import 'dotenv/config';

const SUBSCRIPTIONS_URL = 'https://www.strava.com/api/v3/push_subscriptions';
const id = process.env.STRAVA_CLIENT_ID;
const secret = process.env.STRAVA_CLIENT_SECRET;
const verify = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN ?? 'oyl-webhook-verify';
const [cmd, arg] = process.argv.slice(2);

if (!id || !secret) {
  console.error('❌ STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET must be set');
  process.exit(1);
}

const auth = new URLSearchParams({ client_id: id, client_secret: secret });

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const text = await res.text();
  console.log(res.status, text || '(empty)');
  if (!res.ok) process.exit(1);
}

if (cmd === 'create' && arg) {
  await call(SUBSCRIPTIONS_URL, {
    method: 'POST',
    body: new URLSearchParams({ client_id: id, client_secret: secret, callback_url: arg, verify_token: verify }),
  });
} else if (cmd === 'list') {
  await call(`${SUBSCRIPTIONS_URL}?${auth}`);
} else if (cmd === 'delete' && arg) {
  await call(`${SUBSCRIPTIONS_URL}/${arg}?${auth}`, { method: 'DELETE' });
} else {
  console.error('Usage: strava:subscribe -- create <callback_url> | list | delete <id>');
  process.exit(1);
}
