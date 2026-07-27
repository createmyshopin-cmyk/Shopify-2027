-- Theme builder schema for InsForge (public schema)
-- Run once on the linked project via: npx @insforge/cli db query --file scripts/insforge-theme-builder-schema.sql

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  prompt text,
  status text not null default 'draft',
  thumbnail_url text,
  thumbnail_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists projects_user_id_idx on public.projects (user_id);
alter table public.projects enable row level security;
drop policy if exists "projects_select_own" on public.projects;
drop policy if exists "projects_insert_own" on public.projects;
drop policy if exists "projects_update_own" on public.projects;
drop policy if exists "projects_delete_own" on public.projects;
create policy "projects_select_own" on public.projects for select using (user_id = auth.uid());
create policy "projects_insert_own" on public.projects for insert with check (user_id = auth.uid());
create policy "projects_update_own" on public.projects for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "projects_delete_own" on public.projects for delete using (user_id = auth.uid());

create table if not exists public.project_pages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  page_key text not null,
  label text not null,
  type text not null,
  path text not null,
  html text not null default '',
  status text not null default 'draft',
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, page_key)
);
create index if not exists project_pages_project_id_idx on public.project_pages (project_id);
alter table public.project_pages enable row level security;
drop policy if exists "project_pages_select_own" on public.project_pages;
drop policy if exists "project_pages_insert_own" on public.project_pages;
drop policy if exists "project_pages_update_own" on public.project_pages;
drop policy if exists "project_pages_delete_own" on public.project_pages;
create policy "project_pages_select_own" on public.project_pages for select using (user_id = auth.uid());
create policy "project_pages_insert_own" on public.project_pages for insert with check (user_id = auth.uid());
create policy "project_pages_update_own" on public.project_pages for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "project_pages_delete_own" on public.project_pages for delete using (user_id = auth.uid());

create table if not exists public.project_themes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.projects(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  css text not null default '',
  style_guide text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists project_themes_user_id_idx on public.project_themes (user_id);
alter table public.project_themes enable row level security;
drop policy if exists "project_themes_select_own" on public.project_themes;
drop policy if exists "project_themes_insert_own" on public.project_themes;
drop policy if exists "project_themes_update_own" on public.project_themes;
drop policy if exists "project_themes_delete_own" on public.project_themes;
create policy "project_themes_select_own" on public.project_themes for select using (user_id = auth.uid());
create policy "project_themes_insert_own" on public.project_themes for insert with check (user_id = auth.uid());
create policy "project_themes_update_own" on public.project_themes for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "project_themes_delete_own" on public.project_themes for delete using (user_id = auth.uid());

create table if not exists public.project_messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists project_messages_project_id_idx on public.project_messages (project_id);
alter table public.project_messages enable row level security;
drop policy if exists "project_messages_select_own" on public.project_messages;
drop policy if exists "project_messages_insert_own" on public.project_messages;
drop policy if exists "project_messages_update_own" on public.project_messages;
drop policy if exists "project_messages_delete_own" on public.project_messages;
create policy "project_messages_select_own" on public.project_messages for select using (user_id = auth.uid());
create policy "project_messages_insert_own" on public.project_messages for insert with check (user_id = auth.uid());
create policy "project_messages_update_own" on public.project_messages for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "project_messages_delete_own" on public.project_messages for delete using (user_id = auth.uid());

create table if not exists public.theme_exports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  file_name text not null,
  storage_key text not null,
  download_url text not null,
  status text not null default 'ready',
  file_size bigint not null default 0,
  theme_version text not null default '1.0.0',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists theme_exports_project_id_key on public.theme_exports (project_id);
create index if not exists theme_exports_user_id_idx on public.theme_exports (user_id);
alter table public.theme_exports enable row level security;
drop policy if exists "theme_exports_select_own" on public.theme_exports;
drop policy if exists "theme_exports_insert_own" on public.theme_exports;
drop policy if exists "theme_exports_update_own" on public.theme_exports;
drop policy if exists "theme_exports_delete_own" on public.theme_exports;
create policy "theme_exports_select_own" on public.theme_exports for select using (user_id = auth.uid());
create policy "theme_exports_insert_own" on public.theme_exports for insert with check (user_id = auth.uid());
create policy "theme_exports_update_own" on public.theme_exports for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "theme_exports_delete_own" on public.theme_exports for delete using (user_id = auth.uid());

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  stripe_customer_id text,
  stripe_subscription_id text,
  plan text not null default 'free',
  billing_interval text,
  status text not null default 'free',
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists subscriptions_customer_idx on public.subscriptions (stripe_customer_id);
alter table public.subscriptions enable row level security;
drop policy if exists "read own subscription" on public.subscriptions;
create policy "read own subscription" on public.subscriptions for select using (auth.uid() = user_id);

create table if not exists public.design_references (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  storage_key text not null,
  url text not null,
  mime_type text not null,
  width integer not null default 0,
  height integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists design_references_project_id_idx on public.design_references (project_id);
alter table public.design_references enable row level security;
drop policy if exists "design_references_select_own" on public.design_references;
drop policy if exists "design_references_insert_own" on public.design_references;
drop policy if exists "design_references_update_own" on public.design_references;
drop policy if exists "design_references_delete_own" on public.design_references;
create policy "design_references_select_own" on public.design_references for select using (user_id = auth.uid());
create policy "design_references_insert_own" on public.design_references for insert with check (user_id = auth.uid());
create policy "design_references_update_own" on public.design_references for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "design_references_delete_own" on public.design_references for delete using (user_id = auth.uid());

NOTIFY pgrst, 'reload schema';
