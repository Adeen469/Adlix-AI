-- Adlix Initial Schema & Composite Ownership Constraints
-- Revision 2.0: Free-tier Supabase PostgreSQL + RLS

create extension if not exists "pgcrypto";

-- 1. User Profiles & Preferences
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  avatar_url text,
  plan text not null default 'free' check (plan in ('free')),
  theme text not null default 'dark' check (theme in ('light', 'dark', 'system')),
  default_model text not null default 'auto',
  custom_instructions text not null default '',
  memory_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Prevent users from escalating their own plan column
create or replace function public.protect_profile_plan()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('postgres', 'service_role', 'supabase_admin') then
    new.plan := old.plan;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_plan on public.profiles;
create trigger trg_protect_profile_plan
  before update on public.profiles
  for each row execute function public.protect_profile_plan();

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, 'User'), '@', 1)),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. Projects / Chat Folders
create table if not exists public.folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  color text not null default '#10A37F',
  system_prompt text not null default '',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint folders_id_user_unique unique (id, user_id)
);

-- 3. Conversations
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  folder_id uuid,
  title text not null default 'New chat',
  model_id text not null default 'auto',
  is_pinned boolean not null default false,
  is_archived boolean not null default false,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_id_user_unique unique (id, user_id),
  foreign key (folder_id, user_id)
    references public.folders(id, user_id) on delete set null
);

-- 4. Messages (composite ownership + same-conversation branching parent)
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  parent_id uuid,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null default '',
  attachments jsonb not null default '[]'::jsonb,
  citations jsonb not null default '[]'::jsonb,
  provider_used text,
  model_used text,
  reaction text check (reaction in ('like', 'dislike')),
  is_active_branch boolean not null default true,
  created_at timestamptz not null default now(),
  constraint messages_id_conversation_user_unique unique (id, conversation_id, user_id),
  foreign key (conversation_id, user_id)
    references public.conversations(id, user_id) on delete cascade,
  foreign key (parent_id, conversation_id, user_id)
    references public.messages(id, conversation_id, user_id) on delete set null
);

-- 5. Canvas Documents (versioned code/prose artifacts)
create table if not exists public.canvas_documents (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Untitled document',
  doc_type text not null default 'markdown' check (doc_type in ('markdown', 'code')),
  language text default 'typescript',
  content text not null default '',
  version int not null default 1,
  versions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (conversation_id, user_id)
    references public.conversations(id, user_id) on delete cascade
);

-- 6. Cross-Chat User Memory
create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  content text not null,
  source_conversation_id uuid,
  created_at timestamptz not null default now(),
  foreign key (source_conversation_id, user_id)
    references public.conversations(id, user_id) on delete set null
);

-- 7. Shared Chat Snapshots (owner-only RLS; public reads served via Worker projection)
create table if not exists public.shared_chats (
  id uuid primary key default gen_random_uuid(),
  token_hash text unique not null,
  conversation_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  snapshot_messages jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (conversation_id, user_id)
    references public.conversations(id, user_id) on delete cascade
);

-- 8. Private Attachments Metadata
create table if not exists public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null,
  message_id uuid,
  bucket_id text not null default 'chat-attachments',
  object_path text not null unique,
  original_filename text not null,
  detected_mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text,
  status text not null check (status in ('pending_upload', 'uploaded', 'validated', 'rejected', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (conversation_id, user_id)
    references public.conversations(id, user_id) on delete cascade,
  foreign key (message_id, conversation_id, user_id)
    references public.messages(id, conversation_id, user_id) on delete set null
);

-- 9. Quota & Usage Ledger Tables
create table if not exists public.quota_policies (
  plan text primary key,
  token_limit bigint,
  window_seconds integer,
  daily_message_limit integer,
  updated_at timestamptz not null default now()
);

insert into public.quota_policies (plan, token_limit, window_seconds, daily_message_limit)
values
  ('guest', null, 86400, 5),
  ('free', 25000, 18000, null)
on conflict (plan) do update set
  token_limit = excluded.token_limit,
  window_seconds = excluded.window_seconds,
  daily_message_limit = excluded.daily_message_limit,
  updated_at = now();

create table if not exists public.quota_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  guest_ip_hash bytea,
  request_id text not null,
  reserved_tokens bigint not null default 0 check (reserved_tokens >= 0),
  status text not null check (status in ('reserved', 'settled', 'released', 'uncertain')),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  check (
    (user_id is not null and guest_ip_hash is null)
    or (user_id is null and guest_ip_hash is not null)
  )
);

create unique index if not exists quota_reservations_user_request_unique
  on public.quota_reservations(user_id, request_id)
  where user_id is not null;

create unique index if not exists quota_reservations_guest_request_unique
  on public.quota_reservations(guest_ip_hash, request_id)
  where guest_ip_hash is not null;

create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid references public.quota_reservations(id) on delete set null,
  user_id uuid references auth.users(id) on delete cascade,
  provider text not null,
  model_id text not null,
  request_id text not null,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  other_billable_tokens bigint not null default 0,
  total_tokens bigint generated always as (input_tokens + output_tokens + other_billable_tokens) stored,
  is_estimated boolean not null default false,
  created_at timestamptz not null default now(),
  unique (provider, request_id)
);

create table if not exists public.guest_daily_usage (
  ip_hash bytea not null,
  usage_date date not null,
  used_messages integer not null default 0,
  reserved_messages integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (ip_hash, usage_date),
  check (used_messages >= 0 and reserved_messages >= 0)
);

create table if not exists public.provider_daily_usage (
  provider text not null,
  credential_scope text not null,
  usage_date date not null,
  requests integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  search_credits integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (provider, credential_scope, usage_date)
);

-- Indexes
create index if not exists idx_conversations_user_updated
  on public.conversations(user_id, is_archived, is_pinned desc, last_message_at desc);
create index if not exists idx_messages_conversation_created
  on public.messages(conversation_id, created_at asc);
create index if not exists idx_messages_user_created
  on public.messages(user_id, created_at desc);
create index if not exists idx_folders_user
  on public.folders(user_id, sort_order asc);
create index if not exists idx_memories_user
  on public.memories(user_id, created_at desc);
create index if not exists idx_shared_token_hash
  on public.shared_chats(token_hash) where is_active = true;
create index if not exists idx_attachments_user_conv
  on public.attachments(user_id, conversation_id, created_at desc);
create index if not exists idx_usage_events_user_created
  on public.usage_events(user_id, created_at desc);
create index if not exists idx_quota_reservations_user_status
  on public.quota_reservations(user_id, status, created_at desc);
create index if not exists idx_guest_daily_usage_date
  on public.guest_daily_usage(ip_hash, usage_date);

-- Enable Row-Level Security on all tables
alter table public.profiles enable row level security;
alter table public.folders enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.canvas_documents enable row level security;
alter table public.memories enable row level security;
alter table public.shared_chats enable row level security;
alter table public.attachments enable row level security;
alter table public.quota_policies enable row level security;
alter table public.quota_reservations enable row level security;
alter table public.usage_events enable row level security;
alter table public.guest_daily_usage enable row level security;
alter table public.provider_daily_usage enable row level security;

-- RLS Policies (Authenticated user ownership + parent ownership verification)
drop policy if exists "Users read own profile" on public.profiles;
create policy "Users read own profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "Users manage own folders" on public.folders;
create policy "Users manage own folders"
  on public.folders for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users manage own conversations" on public.conversations;
create policy "Users manage own conversations"
  on public.conversations for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users manage messages in own conversations" on public.messages;
create policy "Users manage messages in own conversations"
  on public.messages for all to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id and c.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = messages.conversation_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users manage canvas in own conversations" on public.canvas_documents;
create policy "Users manage canvas in own conversations"
  on public.canvas_documents for all to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = canvas_documents.conversation_id and c.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = canvas_documents.conversation_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users manage own memories" on public.memories;
create policy "Users manage own memories"
  on public.memories for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Owner-only RLS for shared_chats (public access goes through Worker /api/v1/share/:token)
drop policy if exists "Users manage own shared chats" on public.shared_chats;
create policy "Users manage own shared chats"
  on public.shared_chats for all to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = shared_chats.conversation_id and c.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = shared_chats.conversation_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users manage attachments in own conversations" on public.attachments;
create policy "Users manage attachments in own conversations"
  on public.attachments for all to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = attachments.conversation_id and c.user_id = (select auth.uid())
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = attachments.conversation_id and c.user_id = (select auth.uid())
    )
  );

-- Users can read their own usage_events; writes happen strictly via Worker service_role RPCs
drop policy if exists "Users read own usage events" on public.usage_events;
create policy "Users read own usage events"
  on public.usage_events for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Authenticated read quota policies" on public.quota_policies;
create policy "Authenticated read quota policies"
  on public.quota_policies for select to authenticated
  using (true);
