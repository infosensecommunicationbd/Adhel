-- The first save of the homepage content inserted its row and every save
-- after it failed with "UPDATE requires a WHERE clause": the function updated
-- the singleton with no predicate, and this database runs the safe-update
-- guard that refuses exactly that. The row is now found by id and updated by
-- id. Same fix as 20260905000600 made for the pop-up offer.
--
-- Rewritten from the installed body (pg_get_functiondef); the only change
-- is the update.
create or replace function private.save_homepage_content(p_content jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_block text;
  v_id uuid;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is null or v_role not in ('admin', 'manager') then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator or manager can edit the homepage content';
  end if;

  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception using
      errcode = '22023',
      message = 'Homepage content must be an object';
  end if;

  foreach v_block in array array['steps', 'promise', 'offer', 'faq', 'contact']
  loop
    if p_content ? v_block and jsonb_typeof(p_content -> v_block) <> 'object' then
      raise exception using
        errcode = '22023',
        message = format('Homepage block "%s" must be an object', v_block);
    end if;
  end loop;

  if pg_column_size(p_content) > 65536 then
    raise exception using
      errcode = '22023',
      message = 'Homepage content is too large to save';
  end if;

  select id into v_id
  from public.homepage_content
  limit 1;

  if v_id is null then
    insert into public.homepage_content (content)
    values (p_content);
  else
    update public.homepage_content
    set content = p_content
    where id = v_id;
  end if;

  return private.get_homepage_content();
end;
$$;
