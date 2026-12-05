/* The owner account is pinned open.

   Two rules now sit in front of every role change:

   1. contact@example.com can never have its role or active flag changed by
      anyone, including itself. It is the account the shop is actually run from,
      so it must survive any mistake made on the Staff access screen.
   2. Nobody may change their own role or status. Another administrator has to
      make that change, which is what stops a self-demotion from hiding the only
      screen able to undo it.

   The owner is resolved by email rather than a pinned id so the rule stays
   readable and survives a rebuilt database. Everything else is unchanged: the
   owner may still promote, demote, and deactivate other staff, and other
   administrators may still be changed by an administrator who is not them.

   This is deliberately not escapable from the portal — `authenticated` holds
   only SELECT on public.profiles, so public.set_user_role is the sole path in.
   The break-glass route is the SQL editor or the service-role key, which is the
   point: recovery stays possible for whoever holds the database credentials. */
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
  v_changes_access boolean;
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

  v_changes_access :=
    p_role <> v_previous.role or p_is_active <> v_previous.is_active;

  if v_changes_access
    and exists (
      select 1
      from auth.users u
      where u.id = p_user_id
        and lower(u.email) = 'contact@example.com'
    )
  then
    raise exception using errcode = '42501',
      message = 'The owner account is locked. Its role and status cannot be changed here.';
  end if;

  if v_changes_access and p_user_id = (select auth.uid()) then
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
