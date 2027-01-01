-- BYOK keys live on the server, encrypted, tied to the account --
-- not in the browser. Same key works on every device after login.
create table if not exists public.adlix_byok_keys (
  user_id uuid not null references public.adlix_users(id) on delete cascade,
  provider text not null,
  api_key_enc text not null,
  key_hint text,
  model_id text,
  base_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.adlix_byok_keys enable row level security;
grant all on public.adlix_byok_keys to service_role;
