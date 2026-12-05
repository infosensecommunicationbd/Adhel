begin;

-- The account page now shows a shopper the same three things staff hold about
-- them: profile, saved addresses, and orders. Addresses already have owner RLS
-- plus table grants (20260727000400), so they need nothing here. Identity and
-- the private portrait are staff-only writes today, so each gets one narrow
-- self-service writer. The staff functions and policies are left untouched.

-- Resolves the customer row the caller owns. A guest checkout session is a
-- real auth.users row with its own customers row, so anonymity is filtered out
-- here rather than at each call site: a throwaway session must not be able to
-- park personal data or images on a customer record.
create or replace function private.my_customer_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.customers c
  where c.user_id = (select auth.uid())
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
$$;

comment on function private.my_customer_id() is
  'Customer row owned by the signed-in, non-anonymous session; null for guests.';

revoke all on function private.my_customer_id() from public, anon;
grant execute on function private.my_customer_id() to authenticated;

-- public.customers carries no update grant for authenticated, so the shopper's
-- own name and phone move through this definer instead of PostgREST. Only the
-- two display columns are writable: email stays tied to the auth identity, and
-- role lives on profiles and is never reachable from here.
create or replace function public.update_my_customer(
  new_full_name text,
  new_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid := (select private.my_customer_id());
  v_name text := nullif(btrim(coalesce(new_full_name, '')), '');
  v_phone text := nullif(btrim(coalesce(new_phone, '')), '');
begin
  if v_customer_id is null then
    raise exception using
      errcode = '42501',
      message = 'Sign in to update your profile';
  end if;

  if length(coalesce(v_name, '')) > 120 then
    raise exception using
      errcode = '22001',
      message = 'That name is too long';
  end if;

  if length(coalesce(v_phone, '')) > 40 then
    raise exception using
      errcode = '22001',
      message = 'That phone number is too long';
  end if;

  update public.customers c
  set
    full_name = v_name,
    phone = v_phone,
    updated_at = now()
  where c.id = v_customer_id;

  return jsonb_build_object(
    'customer_id', v_customer_id,
    'full_name', v_name,
    'phone', v_phone
  );
end;
$$;

-- Same contract as the staff writer in 20260806001500: the path must be an
-- uploaded object inside the caller's own folder in the private bucket, never
-- a URL. Passing null clears the photo, which is how removal works.
create or replace function public.set_my_customer_photo(new_photo_path text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid := (select private.my_customer_id());
  v_path text := nullif(btrim(coalesce(new_photo_path, '')), '');
begin
  if v_customer_id is null then
    raise exception using
      errcode = '42501',
      message = 'Sign in to change your photo';
  end if;

  if v_path is not null and (
    split_part(v_path, '/', 1) <> v_customer_id::text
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
      message = 'The photo must be an uploaded private object owned by this customer';
  end if;

  update public.customers c
  set
    photo_url = v_path,
    updated_at = now()
  where c.id = v_customer_id;

  return jsonb_build_object(
    'customer_id', v_customer_id,
    'photo_path', v_path
  );
end;
$$;

revoke all on function public.update_my_customer(text, text) from public, anon;
grant execute on function public.update_my_customer(text, text) to authenticated;

revoke all on function public.set_my_customer_photo(text) from public, anon;
grant execute on function public.set_my_customer_photo(text) to authenticated;

-- Storage: the owner reaches only their own folder. The bucket stays private,
-- so display still goes through a short-lived signed URL, and the staff
-- policies from 20260806001500 continue to cover the whole bucket for staff.
drop policy if exists customer_images_storage_owner_read on storage.objects;
create policy customer_images_storage_owner_read
on storage.objects for select
to authenticated
using (
  bucket_id = 'customer-images'
  and (storage.foldername(name))[1] = (select private.my_customer_id())::text
);

drop policy if exists customer_images_storage_owner_insert on storage.objects;
create policy customer_images_storage_owner_insert
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'customer-images'
  and (storage.foldername(name))[1] = (select private.my_customer_id())::text
);

drop policy if exists customer_images_storage_owner_update on storage.objects;
create policy customer_images_storage_owner_update
on storage.objects for update
to authenticated
using (
  bucket_id = 'customer-images'
  and (storage.foldername(name))[1] = (select private.my_customer_id())::text
)
with check (
  bucket_id = 'customer-images'
  and (storage.foldername(name))[1] = (select private.my_customer_id())::text
);

drop policy if exists customer_images_storage_owner_delete on storage.objects;
create policy customer_images_storage_owner_delete
on storage.objects for delete
to authenticated
using (
  bucket_id = 'customer-images'
  and (storage.foldername(name))[1] = (select private.my_customer_id())::text
);

commit;
