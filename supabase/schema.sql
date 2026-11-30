-- Daily Habits — Supabase schema
--
-- Run this once in the Supabase dashboard:
--   SQL Editor → New query → paste everything below → Run.
--
-- The app talks to Supabase with the publishable (anon) key, so these policies
-- let that key read and write backups. Anyone who has the publishable key can
-- therefore read the backup rows. If you want them private, enable Supabase
-- Auth, change the policies to use auth.uid(), and keep the server's
-- SUPABASE_SERVICE_KEY (never the publishable key) in the app's environment.

create table if not exists public.habit_backups (
  user_id     text primary key,
  username    text not null,
  habit_count integer not null default 0,
  entry_count integer not null default 0,
  state       jsonb not null,
  updated_at  timestamptz not null default now()
);

alter table public.habit_backups enable row level security;

drop policy if exists "habit backups read" on public.habit_backups;
create policy "habit backups read"
  on public.habit_backups for select
  using (true);

drop policy if exists "habit backups insert" on public.habit_backups;
create policy "habit backups insert"
  on public.habit_backups for insert
  with check (true);

drop policy if exists "habit backups update" on public.habit_backups;
create policy "habit backups update"
  on public.habit_backups for update
  using (true)
  with check (true);

-- Ask PostgREST to pick up the new table immediately.
notify pgrst, 'reload schema';
