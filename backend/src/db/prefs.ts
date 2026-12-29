import supabase from './client.ts';

export type OptionalPref = 'show_changes' | 'calibrate_reps' | 'show_signature';

/**
 * Reads one opt-in preference on its own (not in the shared user selects), so a database that
 * hasn't had its column added yet just means "off" instead of breaking every query.
 */
export async function readFlag(userId: number | string, column: OptionalPref): Promise<boolean> {
  const { data, error } = await supabase
    .from('users')
    .select(column)
    .eq('id', userId)
    .maybeSingle<Record<string, boolean | null>>();
  if (error) console.warn(`Could not read ${column} preference (treating as off):`, error.message);
  return !error && data?.[column] === true;
}
