/* Customer product reviews. Applied to the hosted project as "product_reviews".

   A rating is only worth showing if it came from someone who actually received
   the product, so nothing here can be written directly: the table has no insert
   or update policy at all, and the only way in is save_product_review, which
   checks the caller's own order history first. Reads are the same story — the
   table itself is never readable by the public, because a row carries the
   customer it belongs to. The storefront reads through get_product_reviews,
   which returns a display name and nothing else that identifies anyone. */

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  body text check (body is null or char_length(body) <= 1200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  /* One review per shopper per product; a second submission edits the first. */
  unique (product_id, customer_id)
);

create index if not exists product_reviews_product_idx
  on public.product_reviews (product_id);
create index if not exists product_reviews_customer_idx
  on public.product_reviews (customer_id);

alter table public.product_reviews enable row level security;

/* A shopper may read their own review so the form can be prefilled, and staff
   may read every review so they can moderate one. Nobody else reads this table
   directly. */
drop policy if exists product_reviews_owner_or_staff_read on public.product_reviews;
create policy product_reviews_owner_or_staff_read
  on public.product_reviews
  for select
  to authenticated
  using (
    (select private.owns_customer(product_reviews.customer_id))
    or (select private.is_staff())
  );

/* Taking a review back is the shopper's own right, and removing an abusive one
   is the store's. */
drop policy if exists product_reviews_owner_or_staff_delete on public.product_reviews;
create policy product_reviews_owner_or_staff_delete
  on public.product_reviews
  for delete
  to authenticated
  using (
    (select private.owns_customer(product_reviews.customer_id))
    or (select private.is_staff())
  );

/* The customer record behind the current session, if there is one. */
create or replace function private.current_customer_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.customers c
  where c.user_id = (select auth.uid())
  order by c.created_at
  limit 1;
$$;

/* Has this session's customer actually received this product? Paid, partially
   fulfilled, and fulfilled all mean the goods reached them or were paid for;
   a draft, a pending or cancelled order, and a refund do not. */
create or replace function private.has_purchased_product(target_product_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.orders o
    join public.order_items oi on oi.order_id = o.id
    join public.product_variants v on v.id = oi.variant_id
    join public.customers c on c.id = o.customer_id
    where v.product_id = target_product_id
      and c.user_id = (select auth.uid())
      and o.status in (
        'paid'::public.order_status,
        'partially_fulfilled'::public.order_status,
        'fulfilled'::public.order_status
      )
  );
$$;

/* What the storefront may ask before it offers the form. */
create or replace function public.can_review_product(target_product_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select auth.uid()) is not null
    and not coalesce(
      ((select auth.jwt()) ->> 'is_anonymous')::boolean,
      false
    )
    and private.has_purchased_product(target_product_id);
$$;

/* Public review list. The author is a first name at most — never an email, a
   phone number, a photo, or the customer id. */
create or replace function public.get_product_reviews(target_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', entry.id,
        'rating', entry.rating,
        'body', entry.body,
        'author', entry.author,
        'created_at', entry.created_at
      )
      order by entry.created_at desc
    ),
    '[]'::jsonb
  )
  from (
    select
      r.id,
      r.rating,
      r.body,
      nullif(split_part(coalesce(c.full_name, ''), ' ', 1), '') as author,
      r.created_at
    from public.product_reviews r
    join public.customers c on c.id = r.customer_id
    where r.product_id = target_product_id
  ) entry;
$$;

/* The only way a review is written. A signed-out or anonymous session, or one
   that never received the product, is refused rather than quietly ignored. */
create or replace function public.save_product_review(
  target_product_id uuid,
  target_rating integer,
  target_body text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  acting_customer uuid;
  saved public.product_reviews;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to review a product.' using errcode = '42501';
  end if;

  if coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) then
    raise exception 'Create an account to review a product.' using errcode = '42501';
  end if;

  if target_rating is null or target_rating < 1 or target_rating > 5 then
    raise exception 'A rating must be between 1 and 5.' using errcode = '22023';
  end if;

  acting_customer := private.current_customer_id();
  if acting_customer is null then
    raise exception 'No customer record is linked to this account.'
      using errcode = '42501';
  end if;

  if not private.has_purchased_product(target_product_id) then
    raise exception 'Only a shopper who received this product can review it.'
      using errcode = '42501';
  end if;

  insert into public.product_reviews
    (product_id, customer_id, rating, body)
  values
    (target_product_id, acting_customer, target_rating::smallint,
     nullif(btrim(coalesce(target_body, '')), ''))
  on conflict (product_id, customer_id) do update
    set rating = excluded.rating,
        body = excluded.body,
        updated_at = now()
  returning * into saved;

  return jsonb_build_object(
    'id', saved.id,
    'rating', saved.rating,
    'body', saved.body,
    'created_at', saved.created_at
  );
end;
$$;

create or replace function public.delete_product_review(target_product_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  acting_customer uuid;
begin
  acting_customer := private.current_customer_id();
  if acting_customer is null then
    raise exception 'Sign in to remove your review.' using errcode = '42501';
  end if;

  delete from public.product_reviews r
  where r.product_id = target_product_id
    and r.customer_id = acting_customer;
end;
$$;

revoke all on function private.current_customer_id() from public;
revoke all on function private.has_purchased_product(uuid) from public;

grant execute on function public.get_product_reviews(uuid) to anon, authenticated;
grant execute on function public.can_review_product(uuid) to anon, authenticated;
grant execute on function public.save_product_review(uuid, integer, text) to authenticated;
grant execute on function public.delete_product_review(uuid) to authenticated;

/* The storefront catalog now carries each product's rating so the shop, the
   category pages, and the star filter all read one number from one place.
   Everything else about this function is unchanged. */
create or replace function private.get_storefront_catalog()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'product_id', entry.product_id,
        'variant_id', entry.variant_id,
        'sku', entry.sku,
        'product_name', entry.product_name,
        'variant_name', entry.variant_name,
        'unit_name', entry.unit_name,
        'brand', entry.brand,
        'image_url', entry.image_url,
        'category_name', entry.category_name,
        'price', entry.price,
        'compare_at_price', entry.compare_at_price,
        'is_featured', entry.is_featured,
        'available', entry.available,
        'rating_average', entry.rating_average,
        'rating_count', entry.rating_count
      )
      order by entry.category_sort, entry.product_name, entry.variant_name
    ),
    '[]'::jsonb
  )
  from (
    select
      p.id as product_id,
      v.id as variant_id,
      v.sku as sku,
      p.name as product_name,
      v.name as variant_name,
      v.unit_name as unit_name,
      p.brand as brand,
      p.image_url as image_url,
      c.name as category_name,
      coalesce(c.sort_order, 2147483647) as category_sort,
      v.price as price,
      v.compare_at_price as compare_at_price,
      p.is_featured as is_featured,
      coalesce(b.available, 0) as available,
      r.rating_average as rating_average,
      coalesce(r.rating_count, 0) as rating_count
    from public.product_variants v
    join public.products p on p.id = v.product_id
    left join public.categories c on c.id = p.category_id
    left join lateral (
      select sum(ib.available) as available
      from public.inventory_balances ib
      where ib.variant_id = v.id
    ) b on true
    left join lateral (
      select
        round(avg(pr.rating)::numeric, 2) as rating_average,
        count(*)::int as rating_count
      from public.product_reviews pr
      where pr.product_id = p.id
    ) r on true
    where p.status = 'active'
      and v.status = 'active'
  ) entry;
$$;
