-- All user settings on the server: same experience on every device.
alter table public.adlix_users
  add column if not exists preferences jsonb not null default '{}'::jsonb;
