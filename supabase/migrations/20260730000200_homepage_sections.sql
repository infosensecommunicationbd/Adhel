begin;

-- Homepage product sections.
--
-- The home page carried exactly one product grid, hardcoded in JSX, so putting
-- a themed row like "Trending this week" in front of shoppers meant a code
-- change and a deploy. These two tables move the whole idea into the database:
-- staff create as many titled rows as they like, choose the products in each,
-- and order them, all from the admin panel.
--
-- Nothing commercial is stored here. A section holds a title and an ordered
-- list of references; price, stock, image, and discount stay owned by
-- get_storefront_catalog, so a section can never show a stale price.
create table public.homepage_sections (
  id uuid primary key default extensions.gen_random_uuid(),
  title text not null,
  -- Check constraint rather than an enum, for the same reason
  -- hero_banner_slides.text_position is one: 20260727000100 is this project's
  -- type registry and a type declared from a later migration is not found there.
  title_alignment text not null default 'center'
    check (title_alignment in ('left', 'center', 'right')),
  -- How many of the chosen products the row actually shows. Choosing twelve and
  -- displaying six is a normal way to work, so the cap is stored rather than
  -- enforced by trimming the selection.
  max_products integer not null default 12
    check (max_products between 1 and 24),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- sort_order is deliberately not unique here and on the join table below:
-- reordering swaps two rows in one statement, and a non-deferred unique index
-- would abort it midway.
create index homepage_sections_sort
  on public.homepage_sections (sort_order, created_at);

-- Variants, not products. The storefront's Product.id and the admin's
-- InventoryItem.id are both product_variants.id, so this is the level both
-- sides already think in, and a two-pack and a five-pack can sit in different
-- sections. Shape follows supplier_products: surrogate key, unique pair,
-- cascade from both ends.
create table public.homepage_section_products (
  id uuid primary key default extensions.gen_random_uuid(),
  section_id uuid not null
    references public.homepage_sections (id) on delete cascade,
  variant_id uuid not null
    references public.product_variants (id) on delete cascade,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (section_id, variant_id)
);

create index homepage_section_products_sort
  on public.homepage_section_products (section_id, sort_order, created_at);

create trigger homepage_sections_set_updated_at
  before update on public.homepage_sections
  for each row execute function private.set_updated_at();

alter table public.homepage_sections enable row level security;
alter table public.homepage_section_products enable row level security;

grant select on public.homepage_sections to anon, authenticated;
grant select on public.homepage_section_products to anon, authenticated;
grant insert, update, delete on public.homepage_sections to authenticated;
grant insert, update, delete on public.homepage_section_products to authenticated;

-- Staff read switched-off sections too: the admin panel selects these tables
-- directly so it can show a hidden section, while a shopper only ever sees
-- active ones.
create policy homepage_sections_public_read
on public.homepage_sections for select
to anon, authenticated
using (is_active or (select private.is_staff()));

create policy homepage_sections_manager_write
on public.homepage_sections for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

-- A membership row is visible exactly when its section is: the list of products
-- in a hidden section is part of that section's draft.
create policy homepage_section_products_public_read
on public.homepage_section_products for select
to anon, authenticated
using (
  exists (
    select 1
    from public.homepage_sections s
    where s.id = homepage_section_products.section_id
      and (s.is_active or (select private.is_staff()))
  )
);

create policy homepage_section_products_manager_write
on public.homepage_section_products for all
to authenticated
using (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

-- Section read.
--
-- Sections and their product references arrive together, in one round trip, for
-- the same reason the hero banner does: app/page.tsx renders them server-side.
-- p_include_hidden separates the shopper's view from the editor's.
--
-- Only the SKU crosses the wire. The storefront resolves it against whichever
-- catalog is live, which is what lets a section render before Supabase is
-- reachable and keeps one source of truth for price and availability. A
-- reference to an archived product simply fails to resolve and is dropped.
create or replace function private.homepage_sections_config(p_include_hidden boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', section.id,
        'title', section.title,
        'title_alignment', section.title_alignment,
        'max_products', section.max_products,
        'sort_order', section.sort_order,
        'is_active', section.is_active,
        'products', coalesce(
          (
            select jsonb_agg(
              jsonb_build_object(
                'variant_id', v.id,
                'sku', v.sku
              )
              order by entry.sort_order, entry.created_at
            )
            from public.homepage_section_products entry
            join public.product_variants v on v.id = entry.variant_id
            join public.products p on p.id = v.product_id
            where entry.section_id = section.id
              and (
                p_include_hidden
                or (p.status = 'active' and v.status = 'active')
              )
          ),
          '[]'::jsonb
        )
      )
      order by section.sort_order, section.created_at
    ),
    '[]'::jsonb
  )
  from public.homepage_sections section
  where p_include_hidden or section.is_active;
$$;

create or replace function private.get_homepage_sections()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.homepage_sections_config(false);
$$;

-- Definer rather than invoker, for the reason spelled out above
-- public.get_hero_banner_config in 20260727001000: anon has no usage on schema
-- private, so a wrapper running as its caller could not reach what it delegates
-- to. The private function still decides what a caller may see.
create or replace function public.get_homepage_sections()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.get_homepage_sections();
$$;

-- Section write.
--
-- The admin saves every section behind a single button, so this replaces the
-- whole set in one transaction. Writing section by section from the client
-- would let a shopper load a half-updated home page.
--
-- sort_order comes from the payload's array position, at both levels, never
-- from the client, which keeps the order gap-free no matter how the editor
-- reordered it.
create or replace function private.save_homepage_sections(p_sections jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_keep uuid[];
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit the homepage sections';
  end if;

  if p_sections is null or jsonb_typeof(p_sections) <> 'array' then
    raise exception using
      errcode = '22023',
      message = 'Homepage sections must be a list';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_sections) as section
    where btrim(coalesce(section.value ->> 'title', '')) = ''
  ) then
    raise exception using
      errcode = '22023',
      message = 'Every homepage section needs a title';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_sections) as section
    where coalesce(section.value ->> 'title_alignment', 'center')
      not in ('left', 'center', 'right')
  ) then
    raise exception using
      errcode = '22023',
      message = 'Title alignment must be left, center, or right';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_sections) as section
    where coalesce((section.value ->> 'max_products')::integer, 12)
      not between 1 and 24
  ) then
    raise exception using
      errcode = '22023',
      message = 'Choose between 1 and 24 products to display';
  end if;

  select coalesce(array_agg((section.value ->> 'id')::uuid), array[]::uuid[])
    into v_keep
  from jsonb_array_elements(p_sections) as section
  where section.value ->> 'id' is not null;

  delete from public.homepage_sections
  where not (id = any(v_keep));

  insert into public.homepage_sections (
    id,
    title,
    title_alignment,
    max_products,
    sort_order,
    is_active
  )
  select
    coalesce((section.value ->> 'id')::uuid, extensions.gen_random_uuid()),
    btrim(section.value ->> 'title'),
    coalesce(section.value ->> 'title_alignment', 'center'),
    coalesce((section.value ->> 'max_products')::integer, 12),
    (section.ordinality - 1)::integer,
    coalesce((section.value ->> 'is_active')::boolean, true)
  from jsonb_array_elements(p_sections) with ordinality as section(value, ordinality)
  on conflict (id) do update set
    title = excluded.title,
    title_alignment = excluded.title_alignment,
    max_products = excluded.max_products,
    sort_order = excluded.sort_order,
    is_active = excluded.is_active;

  -- Memberships are rebuilt outright rather than diffed. The list is short, the
  -- cascade has already removed the rows of any deleted section, and a rebuild
  -- cannot leave a stale position behind.
  delete from public.homepage_section_products
  where section_id = any(v_keep);

  insert into public.homepage_section_products (
    section_id,
    variant_id,
    sort_order
  )
  select
    (section.value ->> 'id')::uuid,
    (product.value ->> 'variant_id')::uuid,
    (product.ordinality - 1)::integer
  from jsonb_array_elements(p_sections) as section
  cross join lateral jsonb_array_elements(
    coalesce(section.value -> 'products', '[]'::jsonb)
  ) with ordinality as product(value, ordinality)
  where section.value ->> 'id' is not null
    and product.value ->> 'variant_id' is not null
  on conflict (section_id, variant_id) do update set
    sort_order = excluded.sort_order;

  return private.homepage_sections_config(true);
end;
$$;

create or replace function public.save_homepage_sections(sections jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.save_homepage_sections(sections);
$$;

revoke all on function private.homepage_sections_config(boolean) from public;

revoke all on function private.get_homepage_sections() from public;

-- The storefront reads sections before a shopper session exists, so the public
-- wrapper is reachable by anon exactly like get_storefront_catalog.
revoke all on function public.get_homepage_sections() from public;
grant execute on function public.get_homepage_sections() to anon, authenticated;

revoke all on function private.save_homepage_sections(jsonb) from public, anon;
grant execute on function private.save_homepage_sections(jsonb) to authenticated;

revoke all on function public.save_homepage_sections(jsonb) from public, anon;
grant execute on function public.save_homepage_sections(jsonb) to authenticated;

-- Realtime delivery for section edits, so a save in the admin reaches an open
-- storefront tab. Full replica identity is required for the same reason it is
-- on the banner and catalog tables: without it the anon RLS re-check on an
-- update has too little of the row and the event is dropped.
alter table public.homepage_sections replica identity full;
alter table public.homepage_section_products replica identity full;

do $$
declare
  section_table text;
begin
  foreach section_table in array array[
    'homepage_sections',
    'homepage_section_products'
  ]
  loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = section_table
    ) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        section_table
      );
    end if;
  end loop;
end;
$$;

commit;
