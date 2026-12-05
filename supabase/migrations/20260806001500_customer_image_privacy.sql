begin;

-- Customer portraits are personal data. New uploads belong in a private
-- bucket and are exposed to staff only through short-lived signed URLs. The
-- legacy product-images/customers objects are intentionally left in place:
-- operators must migrate references and remove those public objects only
-- after an audit (see OPERATIONS.md).
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'customer-images',
  'customer-images',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists customer_images_storage_staff_read on storage.objects;
create policy customer_images_storage_staff_read
on storage.objects for select
to authenticated
using (
  bucket_id = 'customer-images'
  and (select private.is_staff())
);

drop policy if exists customer_images_storage_staff_insert on storage.objects;
create policy customer_images_storage_staff_insert
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'customer-images'
  and (select private.is_staff())
  and exists (
    select 1
    from public.customers c
    where c.id::text = (storage.foldername(name))[1]
  )
);

drop policy if exists customer_images_storage_staff_update on storage.objects;
create policy customer_images_storage_staff_update
on storage.objects for update
to authenticated
using (
  bucket_id = 'customer-images'
  and (select private.is_staff())
)
with check (
  bucket_id = 'customer-images'
  and (select private.is_staff())
  and exists (
    select 1
    from public.customers c
    where c.id::text = (storage.foldername(name))[1]
  )
);

drop policy if exists customer_images_storage_staff_delete on storage.objects;
create policy customer_images_storage_staff_delete
on storage.objects for delete
to authenticated
using (
  bucket_id = 'customer-images'
  and (select private.is_staff())
);

-- Stop browsers from creating any more customer objects in the public bucket.
-- Public read remains for old URLs until the explicit cleanup runbook has
-- migrated and verified every reference.
drop policy if exists product_images_storage_manager_insert on storage.objects;
create policy product_images_storage_manager_insert
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'product-images'
  and coalesce((storage.foldername(name))[1], '') <> 'customers'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

drop policy if exists product_images_storage_manager_update on storage.objects;
create policy product_images_storage_manager_update
on storage.objects for update
to authenticated
using (
  bucket_id = 'product-images'
  and coalesce((storage.foldername(name))[1], '') <> 'customers'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
)
with check (
  bucket_id = 'product-images'
  and coalesce((storage.foldername(name))[1], '') <> 'customers'
  and (select private.has_any_role(
    array['admin'::public.app_role, 'manager'::public.app_role]
  ))
);

comment on column public.customers.photo_url is
  'Private customer-images object path. Legacy http(s) product-images URLs remain readable until operationally migrated and cleaned up.';

-- Remove the ambiguous name-based writer before introducing the stable-ID
-- overload. Names are neither unique nor immutable and must never select the
-- owner of private media.
revoke all on function public.set_customer_photo(text, text)
  from public, anon, authenticated;
drop function if exists public.set_customer_photo(text, text);

create or replace function public.set_customer_photo(
  customer_id uuid,
  new_photo_path text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_path text := nullif(btrim(coalesce(new_photo_path, '')), '');
  v_role public.app_role;
  v_updated integer;
begin
  select p.role into v_role
  from public.profiles p
  where p.id = (select auth.uid())
    and p.is_active;

  if v_role is null or v_role not in ('admin', 'manager', 'staff') then
    raise exception using
      errcode = '42501',
      message = 'Staff access is required to set a customer photo';
  end if;

  if customer_id is null then
    raise exception using
      errcode = '22004',
      message = 'A customer ID is required';
  end if;

  if v_path is not null and (
    split_part(v_path, '/', 1) <> customer_id::text
    or v_path like '%://%'
    or not exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'customer-images'
        and o.name = v_path
    )
  ) then
    raise exception using
      errcode = '22023',
      message = 'The customer photo must be an uploaded private object owned by this customer';
  end if;

  update public.customers c
  set
    photo_url = v_path,
    updated_at = now()
  where c.id = customer_id;

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception using
      errcode = 'P0002',
      message = 'Customer not found';
  end if;

  return jsonb_build_object(
    'customer_id', customer_id,
    'photo_path', v_path
  );
end;
$$;

-- The old return shape is removed so callers cannot accidentally re-key the
-- photo map by a duplicated or renamed customer name.
revoke all on function public.get_customer_photos()
  from public, anon, authenticated;
drop function if exists public.get_customer_photos();

create function public.get_customer_photos()
returns table (customer_id uuid, photo_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
begin
  select p.role into v_role
  from public.profiles p
  where p.id = (select auth.uid())
    and p.is_active;

  if v_role is null or v_role not in ('admin', 'manager', 'staff') then
    raise exception using
      errcode = '42501',
      message = 'Staff access is required to read customer photos';
  end if;

  return query
  select c.id, c.photo_url
  from public.customers c
  where nullif(btrim(coalesce(c.photo_url, '')), '') is not null;
end;
$$;

revoke all on function public.set_customer_photo(uuid, text)
  from public, anon;
grant execute on function public.set_customer_photo(uuid, text)
  to authenticated;

revoke all on function public.get_customer_photos()
  from public, anon;
grant execute on function public.get_customer_photos()
  to authenticated;

commit;
