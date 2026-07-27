-- Section-matching flow: the shared, read-only Horizon Pro section library
-- (embedded offline by scripts/index-sections.mts) plus one composed homepage
-- per project. Additive — the existing HTML generation path is untouched.

create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- theme_sections: the searchable section library.
-- Rows are derived purely from `base theme/sections/*.liquid` on disk, so the
-- indexer replaces the whole table on each run. Writes are admin-key only.
-- ---------------------------------------------------------------------------
create table if not exists public.theme_sections (
  id bigserial primary key,
  section_type text not null unique,
  display_name text not null,
  style_family text not null,
  roles text[] not null default '{}',
  corpus text not null,
  schema_json jsonb not null,
  image_slots jsonb not null default '[]',
  max_blocks int,
  needs_shopify_data boolean not null default false,
  embedding vector(1536) not null,
  embedding_model text not null default 'openai/text-embedding-3-small',
  theme_version text not null default '2.7.0',
  created_at timestamptz not null default now()
);

create index if not exists theme_sections_family_idx
  on public.theme_sections (style_family);
create index if not exists theme_sections_embedding_hnsw_idx
  on public.theme_sections using hnsw (embedding vector_cosine_ops);

alter table public.theme_sections enable row level security;

-- Every authenticated user reads the same library. No insert/update/delete
-- policy: only the indexing script (admin key, bypasses RLS) may write.
drop policy if exists "theme_sections_select_all" on public.theme_sections;
create policy "theme_sections_select_all" on public.theme_sections for select using (true);
grant select on public.theme_sections to authenticated;

-- ---------------------------------------------------------------------------
-- match_theme_sections: cosine-similarity search over the library.
-- `family_filter` implements the style-family lock; `exclude_needs_data` drops
-- sections that require live products/collections a new store doesn't have.
-- ---------------------------------------------------------------------------
create or replace function public.match_theme_sections(
  query_embedding vector(1536),
  match_count int default 6,
  match_threshold double precision default 0.15,
  family_filter text default null,
  role_filter text default null,
  exclude_needs_data boolean default false
) returns table (
  section_type text,
  display_name text,
  style_family text,
  roles text[],
  schema_json jsonb,
  image_slots jsonb,
  max_blocks int,
  needs_shopify_data boolean,
  similarity double precision
) language sql stable security invoker as $$
  select s.section_type, s.display_name, s.style_family, s.roles,
         s.schema_json, s.image_slots, s.max_blocks, s.needs_shopify_data,
         1 - (s.embedding <=> query_embedding) as similarity
  from public.theme_sections s
  where 1 - (s.embedding <=> query_embedding) >= match_threshold
    and (family_filter is null or s.style_family = family_filter)
    and (role_filter is null or role_filter = any(s.roles))
    and (not exclude_needs_data or s.needs_shopify_data = false)
  order by s.embedding <=> query_embedding
  limit match_count;
$$;

grant execute on function public.match_theme_sections(
  vector, int, double precision, text, text, boolean
) to authenticated;

-- ---------------------------------------------------------------------------
-- project_compositions: one composed homepage per project.
-- `template_json` is the ready-to-ship templates/index.json.
-- ---------------------------------------------------------------------------
create table if not exists public.project_compositions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  prompt text not null default '',
  brief jsonb not null,
  style_family text not null,
  sections jsonb not null,
  template_json text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One composition per project, so saving is an update-then-insert upsert.
create unique index if not exists project_compositions_project_id_key
  on public.project_compositions (project_id);

alter table public.project_compositions enable row level security;
drop policy if exists "project_compositions_select_own" on public.project_compositions;
drop policy if exists "project_compositions_insert_own" on public.project_compositions;
drop policy if exists "project_compositions_update_own" on public.project_compositions;
drop policy if exists "project_compositions_delete_own" on public.project_compositions;
create policy "project_compositions_select_own" on public.project_compositions for select using (user_id = auth.uid());
create policy "project_compositions_insert_own" on public.project_compositions for insert with check (user_id = auth.uid());
create policy "project_compositions_update_own" on public.project_compositions for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "project_compositions_delete_own" on public.project_compositions for delete using (user_id = auth.uid());

NOTIFY pgrst, 'reload schema';
