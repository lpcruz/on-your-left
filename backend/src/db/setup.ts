/**
 * Prints the schema for the Supabase SQL editor, then checks the tables exist.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import supabase from './client.ts';

const here = dirname(fileURLToPath(import.meta.url));
console.log('\n📋 Run this SQL once in your Supabase SQL editor:');
console.log('   https://supabase.com/dashboard/project/_/sql\n');
console.log(readFileSync(join(here, 'schema.sql'), 'utf8'));
console.log('Coming from the old crowd tracker? Then also run db/migrations/002_from_crowd_tracker.sql\n');

console.log('Verifying connection...');
for (const table of ['users', 'workout_updates']) {
  const { error } = await supabase.from(table).select('id').limit(1);
  console.log(error ? `❌ ${table}: ${error.message}` : `✅ ${table} ready`);
}
