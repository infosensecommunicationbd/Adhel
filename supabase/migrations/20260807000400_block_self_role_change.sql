/* An administrator could previously demote themselves whenever a second active
   administrator existed. That is how a working account locked itself out of the
   only screen able to undo the change: the other administrator's password was
   not to hand, so nobody could restore the role.

   Self-service role edits are now refused outright. Changing your own role or
   deactivating yourself always goes through a different administrator, which
   also keeps at least one administrator active without needing the old
   "final administrator" count: you cannot demote yourself, and demoting anyone
   else leaves you in place. */
create or replace function private.set_user_role(
  p_user_id uuid,
  p_role public.app_role,
  p_is_active boolean default true
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous public.profiles%rowtype;
  v_updated public.profiles%rowtype;
begin
  if (select private.current_app_role()) <> 'admin' then
    raise exception using errcode = '42501', message = 'An administrator role is required';
  end if;

  select *
  into v_previous
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'The user profile was not found';
  end if;

  if p_user_id = (select auth.uid())
    and (p_role <> v_previous.role or p_is_active <> v_previous.is_active)
  then
    raise exception using errcode = '42501',
      message = 'You cannot change your own role or status. Another administrator must make this change.';
  end if;

  update public.profiles
  set role = p_role, is_active = p_is_active
  where id = p_user_id
  returning * into v_updated;

  insert into public.audit_events (
    actor_id,
    event_type,
    entity_type,
    entity_id,
    previous_data,
    new_data
  )
  values (
    (select auth.uid()),
    'user_role_changed',
    'profile',
    p_user_id,
    to_jsonb(v_previous),
    to_jsonb(v_updated)
  );

  return v_updated;
end;
$$;
