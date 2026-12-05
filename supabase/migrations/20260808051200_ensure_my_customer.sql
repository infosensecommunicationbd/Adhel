begin;

-- Every auth user gets a customers row from the signup trigger, but accounts
-- that predate it — and any shopper the shop first met at the counter — have
-- either no row or a row that was never linked to a login. Without one there
-- is nothing for an address, a portrait, or an order to hang off, so the
-- account page calls this before it reads anything.
create or replace function public.ensure_my_customer()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_email text;
  v_name text;
  v_customer_id uuid;
begin
  if v_user_id is null
    or coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false)
  then
    raise exception using
      errcode = '42501',
      message = 'Sign in to use your account';
  end if;

  select lower(btrim(u.email)), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '')
  into v_email, v_name
  from auth.users u
  where u.id = v_user_id;

  select c.id into v_customer_id
  from public.customers c
  where c.user_id = v_user_id;

  -- A shopper the shop already knows by email — a counter sale, say — keeps
  -- that record and its history instead of gaining a second, empty one. The
  -- unique index on lower(email) would refuse the duplicate anyway.
  if v_customer_id is null and coalesce(v_email, '') <> '' then
    update public.customers c
    set user_id = v_user_id, updated_at = now()
    where lower(c.email) = v_email
      and c.user_id is null
    returning c.id into v_customer_id;
  end if;

  if v_customer_id is null then
    insert into public.customers (user_id, email, full_name)
    values (v_user_id, nullif(v_email, ''), v_name)
    returning id into v_customer_id;
  end if;

  return jsonb_build_object('customer_id', v_customer_id);
end;
$$;

revoke all on function public.ensure_my_customer() from public, anon;
grant execute on function public.ensure_my_customer() to authenticated;

commit;
