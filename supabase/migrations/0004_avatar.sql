-- Adlix avatar: Google photo URL or user-uploaded (compressed) image.
alter table public.adlix_users add column if not exists avatar_url text;
alter table public.adlix_users add column if not exists avatar_data text;
