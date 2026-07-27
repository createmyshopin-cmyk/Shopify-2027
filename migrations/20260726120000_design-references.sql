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
