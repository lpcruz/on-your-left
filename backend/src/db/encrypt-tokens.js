/**
 * One-time: encrypt any Strava tokens still stored as plaintext.
 * Safe to re-run — already-encrypted rows are skipped.
 *
 *   TOKEN_ENCRYPTION_KEY=... npm run db:encrypt-tokens
 */
import 'dotenv/config';
import supabase from './client.js';
import { assertEncryptionConfig, encryptSecret, isEncrypted } from '../lib/crypto.js';

if (!assertEncryptionConfig()) {
  console.error('❌ Set TOKEN_ENCRYPTION_KEY first (openssl rand -base64 32)');
  process.exit(1);
}

const { data: users, error } = await supabase.from('users').select('id, access_token, refresh_token');
if (error) {
  console.error('❌', error.message);
  process.exit(1);
}

let done = 0;
for (const u of users) {
  if (isEncrypted(u.access_token) && isEncrypted(u.refresh_token)) continue;
  const { error: upErr } = await supabase
    .from('users')
    .update({ access_token: encryptSecret(u.access_token), refresh_token: encryptSecret(u.refresh_token) })
    .eq('id', u.id);
  if (upErr) console.error(`❌ user ${u.id}: ${upErr.message}`);
  else done++;
}
console.log(`✅ Encrypted ${done} of ${users.length} users (rest were already encrypted)`);
