-- Liftbook cloud schema. Run once in the Supabase SQL editor (Dashboard > SQL Editor > New query > paste > Run).
-- Safe to re-run: every statement is idempotent.

-- ---------- one row per user: the public username ----------
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  username   text not null check (username ~ '^[a-z0-9_]{3,20}$'),
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_username_key on public.profiles (lower(username));
alter table public.profiles enable row level security;
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles for select using (user_id = auth.uid());
-- no insert/update/delete policies: rows are created by the trigger below and removed with the account.

-- ---------- all training data: one row per record ----------
-- kind: sessions | exercises | templates | meals | weights | foods | kv (settings, profile, gyms, schedule)
-- Deletes are kept as rows with deleted = true so other devices learn about them.
create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text        not null check (kind in ('sessions','exercises','templates','meals','weights','foods','kv')),
  id         text        not null check (char_length(id) between 1 and 80),
  data       jsonb       check (data is null or pg_column_size(data) < 100000),
  deleted    boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);
create index if not exists records_user_updated on public.records (user_id, updated_at);
alter table public.records enable row level security;
drop policy if exists "own records" on public.records;
create policy "own records" on public.records for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- The server stamps updated_at, so sync never depends on a phone's clock for "what changed since".
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records for each row execute function public.touch_updated_at();

-- ---------- signup: create the profile from the username sent with the sign-up ----------
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare u text := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
begin
  if u !~ '^[a-z0-9_]{3,20}$' then raise exception 'invalid username'; end if;
  insert into public.profiles (user_id, username) values (new.id, u);
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- helpers the app calls before sign-in ----------
create or replace function public.username_available(u text) returns boolean
language sql security definer set search_path = public stable as
$$ select not exists (select 1 from public.profiles where lower(username) = lower(u)) $$;

-- Sign-in by username needs the email behind it. TRADE-OFF: anyone can ask "which email belongs to username X".
-- Fine for a small friends app; do not copy this for a public product (use email-only login there).
create or replace function public.email_for_username(u text) returns text
language sql security definer set search_path = public, auth stable as
$$ select au.email::text from public.profiles p join auth.users au on au.id = p.user_id where lower(p.username) = lower(u) $$;

-- "Delete my account": removes the login, and (by cascade) the profile and every record.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as
$$ begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke all on function public.username_available(text), public.email_for_username(text), public.delete_my_account() from public;
grant execute on function public.username_available(text), public.email_for_username(text) to anon, authenticated;
grant execute on function public.delete_my_account() to authenticated;

-- Table access for signed-in users (row-level security above still limits them to their own rows).
grant select, insert, update, delete on public.records to authenticated;
grant select on public.profiles to authenticated;

-- In-app feedback from signed-in testers. Insert-only: people can send, nobody can read anyone's feedback through the API.
-- You read it in the dashboard (Table Editor -> feedback), which uses the owner role.
create table if not exists public.feedback (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('bug','idea','like')),
  message    text not null check (char_length(message) between 3 and 2000),
  meta       jsonb check (meta is null or pg_column_size(meta) < 4000),
  created_at timestamptz not null default now()
);
alter table public.feedback enable row level security;
drop policy if exists "send own feedback" on public.feedback;
create policy "send own feedback" on public.feedback for insert to authenticated with check (user_id = auth.uid());
grant insert on public.feedback to authenticated;
