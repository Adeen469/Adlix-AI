-- Adlix own authentication (Cloudflare Workers). Supabase = database only.
-- Run once in Supabase SQL editor. Safe to re-run.

create extension if not exists "pgcrypto";

-- Users owned by Adlix auth, not Supabase Auth.
create table if not exists public.adlix_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  display_name text,
  status text not null default 'pending' check (status in ('pending','active','disabled')),
  role text not null default 'user' check (role in ('user','admin')),
  email_otp_2fa boolean not null default false,
  totp_secret_enc text,
  totp_enabled boolean not null default false,
  failed_logins int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_adlix_users_email on public.adlix_users (lower(email));

-- One-time tokens: activation, password reset, email OTP 2FA.
create table if not exists public.adlix_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.adlix_users(id) on delete cascade,
  kind text not null check (kind in ('activation','password_reset','email_otp')),
  token_hash text not null,
  browser_hash text,
  attempts int not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_adlix_tokens_user_kind on public.adlix_tokens (user_id, kind, created_at desc);

-- Sessions: only the hash is stored.
create table if not exists public.adlix_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.adlix_users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists idx_adlix_sessions_user on public.adlix_sessions (user_id);

-- Passkeys (WebAuthn credentials).
create table if not exists public.adlix_passkeys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.adlix_users(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null default 0,
  transports text,
  created_at timestamptz not null default now()
);

-- Recovery codes: hashed, single use.
create table if not exists public.adlix_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.adlix_users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- Lock everything down: only service_role (Worker) may touch these tables.
alter table public.adlix_users enable row level security;
alter table public.adlix_tokens enable row level security;
alter table public.adlix_sessions enable row level security;
alter table public.adlix_passkeys enable row level security;
alter table public.adlix_recovery_codes enable row level security;
-- No policies on purpose: anon/authenticated get nothing.
