begin;

-- The singleton update named no row, and this database runs the safe-update
-- guard that refuses an UPDATE without a WHERE clause, so every save from the
-- portal failed with "UPDATE requires a WHERE clause". The row is now updated
-- by its id. Everything else in the function is as 20260905000400 wrote it.
create or replace function private.save_promo_popup(p_content jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_id uuid;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit the pop-up offer';
  end if;

  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception using
      errcode = '22023',
      message = 'Pop-up content must be an object';
  end if;

  if p_content ? 'slides' and jsonb_typeof(p_content -> 'slides') <> 'array' then
    raise exception using
      errcode = '22023',
      message = 'Pop-up slides must be a list';
  end if;

  if pg_column_size(p_content) > 16384 then
    raise exception using
      errcode = '22023',
      message = 'Pop-up content is too large to save';
  end if;

  select id into v_id from public.promo_popup limit 1;

  if v_id is null then
    insert into public.promo_popup (content) values (p_content);
  else
    update public.promo_popup set content = p_content where id = v_id;
  end if;

  return private.get_promo_popup();
end;
$$;

commit;
