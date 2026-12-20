// Supabase connection for family sync.
// Both values are public by design (they ship to every browser); the database
// rules in supabase/schema.sql decide who can see what.
// Leave them blank to run Fork on a single device without sign-in.

export const SUPABASE_URL = '';
export const SUPABASE_KEY = '';
