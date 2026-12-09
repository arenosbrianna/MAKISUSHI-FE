-- Run once in the Supabase SQL Editor before using Account settings.
-- The table is managed only through the DSS server; keep RLS enabled without anon/authenticated policies.
create table if not exists public.dss_user (
  user_id bigint generated always as identity primary key,
  username varchar(32) not null unique,
  display_name varchar(80) not null,
  password_salt varchar(64) not null,
  password_hash varchar(128) not null,
  role varchar(16) not null check (role in ('admin', 'manager', 'staff')),
  is_active boolean not null default true,
  created_by varchar(64) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.dss_user enable row level security;
