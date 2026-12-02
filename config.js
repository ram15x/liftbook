// Supabase project for cloud sync. The URL and the anon (public) key are meant to be public: the database rules
// (row level security, see supabase/schema.sql) are what keep each user's data private, not the key.
// Leave both empty to run Liftbook as a purely local app.
export const SUPABASE = { url: '', anonKey: '' };
