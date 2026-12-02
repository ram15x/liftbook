# Supabase setup (about 10 minutes)

1. supabase.com > New project (free plan). Pick the region nearest you (Mumbai for India). Save the database password somewhere; the app never needs it.
2. **SQL Editor** > New query > paste all of `schema.sql` > Run. It should say "Success".
3. **Authentication > Sign In / Providers > Email**: keep Email enabled. For a friends-only app, turn **Confirm email** off so sign-up works instantly (the free plan's built-in email sender is limited to a few mails an hour).
4. **Authentication > URL Configuration**: set **Site URL** to `https://ram15x.github.io/liftbook/` (password-reset links come back here).
5. **Project Settings > API**: copy the **Project URL** and the **anon public** key into `config.js`. The anon key is public by design; the row level security rules in `schema.sql` protect the data. Never put the `service_role` key anywhere in this repo.
6. Free projects pause after about a week with no activity; open the app or the dashboard to wake it.

What is stored: your sessions, exercises you added or edited, templates, meals, weights, saved foods, settings, profile, gyms and weekly split. Never stored: AI API keys.
