-- Run this once in the Supabase SQL Editor.
create table if not exists public.videos (
  id uuid primary key,
  title text not null,
  storage_path text not null unique,
  duration integer not null default 0,
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  username text not null,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_created_at_idx
  on public.chat_messages (created_at desc);

create table if not exists public.channel_settings (
  key text primary key,
  value jsonb not null default 'null'::jsonb,
  updated_at timestamptz not null default now()
);

-- The backend uses the Supabase service-role key. Keep these tables and
-- the storage bucket private; never put the service-role key in index.html.
alter table public.videos enable row level security;
alter table public.chat_messages enable row level security;
alter table public.channel_settings enable row level security;

insert into storage.buckets (id, name, public, file_size_limit)
values ('rec-tv-videos', 'rec-tv-videos', false, 524288000)
on conflict (id) do nothing;
