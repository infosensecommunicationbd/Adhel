-- Full backup and restore, for moving the shop to another Supabase project.
--
-- Settings > Backup calls export_full_backup to read every business table in
-- one shot (definer, so RLS does not hide rows from the archive), and
-- import_full_backup to load that archive into a fresh project. Both are
-- admin-only inside the function; the storage objects themselves travel
-- through the client, which zips them next to the JSON.
--
-- What a restore must survive:
--   * auth.users ids differ between projects. Staff references (created_by,
--     actor_id, …) are remapped by account email; a person who has not signed
--     up on the new server yet falls back to the admin running the restore.
--     Shopper links (customers.user_id) are matched by email or dropped.
--   * Immutability triggers (stock_movements, audit_events, returns, …) and
--     orders_set_source would block or rewrite history while it is copied
--     over, so user triggers are disabled inside the restore transaction.
--     This is the one sanctioned exception to those guarantees: it replaces
--     the whole ledger with another server's whole ledger, never edits rows.
--   * shopping carts, scanner queues, and webhook logs are momentary and are
--     not carried over; the restore clears them so catalog rows they
--     reference can be replaced.

-- Insert order (parents before children). The delete pass walks it backwards.
-- profiles is deliberately absent: rows belong to the target's auth.users and
-- are matched by email instead of copied.
create function private.backup_table_list()
returns text[]
language sql
immutable
set search_path to ''
as $function$
  select array[
    'categories',
    'inventory_locations',
    'suppliers',
    'products',
    'product_variants',
    'product_images',
    'product_barcodes',
    'supplier_products',
    'customers',
    'customer_addresses',
    'inventory_operations',
    'commerce_operations',
    'orders',
    'order_items',
    'order_status_events',
    'payment_intents',
    'stock_movements',
    'inventory_balances',
    'inventory_reservations',
    'purchase_orders',
    'purchase_order_items',
    'purchase_order_operations',
    'purchase_order_receipts',
    'purchase_order_receipt_items',
    'inventory_adjustments',
    'inventory_adjustment_items',
    'stock_counts',
    'stock_count_items',
    'returns',
    'return_items',
    'product_reviews',
    'hero_banner_settings',
    'hero_banner_slides',
    'homepage_sections',
    'homepage_section_products',
    'delivery_settings',
    'inventory_devices',
    'sync_operations',
    'audit_events'
  ];
$function$;

-- Which columns of each table point at profiles(id). Kept beside the table
-- list so adding a table means touching one migration, not hunting callers.
create function private.backup_profile_columns()
returns jsonb
language sql
immutable
set search_path to ''
as $function$
  select jsonb_build_object(
    'products', jsonb_build_array('created_by'),
    'inventory_operations', jsonb_build_array('actor_id'),
    'commerce_operations', jsonb_build_array('actor_id'),
    'order_status_events', jsonb_build_array('actor_id'),
    'stock_movements', jsonb_build_array('actor_id'),
    'purchase_orders', jsonb_build_array('created_by', 'approved_by'),
    'purchase_order_operations', jsonb_build_array('actor_id'),
    'purchase_order_receipts', jsonb_build_array('received_by'),
    'inventory_adjustments', jsonb_build_array('created_by', 'approved_by'),
    'stock_counts', jsonb_build_array('started_by', 'submitted_by', 'posted_by'),
    'stock_count_items', jsonb_build_array('counted_by'),
    'returns', jsonb_build_array('created_by', 'approved_by'),
    'inventory_devices', jsonb_build_array('assigned_user_id'),
    'sync_operations', jsonb_build_array('user_id'),
    'audit_events', jsonb_build_array('actor_id')
  );
$function$;

-- Rewrites every profile reference in a rowset through the old-id → new-id
-- map. Null stays null; a non-null id with no match becomes the fallback (the
-- admin running the restore), so NOT NULL columns always land.
create function private.backup_remap_profiles(
  p_rows jsonb,
  p_columns jsonb,
  p_map jsonb,
  p_fallback uuid
)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  v_out jsonb := '[]'::jsonb;
  v_row jsonb;
  v_col text;
  v_val text;
begin
  if p_columns is null or p_columns = '[]'::jsonb then
    return coalesce(p_rows, '[]'::jsonb);
  end if;

  for v_row in select value from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    for v_col in select jsonb_array_elements_text(p_columns)
    loop
      v_val := v_row ->> v_col;
      if v_val is not null then
        v_row := jsonb_set(
          v_row,
          array[v_col],
          to_jsonb(coalesce(p_map ->> v_val, p_fallback::text))
        );
      end if;
    end loop;
    v_out := v_out || jsonb_build_array(v_row);
  end loop;

  return v_out;
end;
$function$;

create function private.export_full_backup()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_tables jsonb := '{}'::jsonb;
  v_name text;
  v_rows jsonb;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is distinct from 'admin' then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can export a full backup';
  end if;

  foreach v_name in array private.backup_table_list()
  loop
    execute format(
      'select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t',
      v_name
    ) into v_rows;
    v_tables := v_tables || jsonb_build_object(v_name, v_rows);
  end loop;

  -- Profiles travel with their account email so the restore can recognise
  -- the same people on the new server's auth.users.
  select coalesce(
    jsonb_agg(to_jsonb(p) || jsonb_build_object('email', lower(u.email))),
    '[]'::jsonb
  )
  into v_rows
  from public.profiles p
  join auth.users u on u.id = p.id;
  v_tables := v_tables || jsonb_build_object('profiles', v_rows);

  return jsonb_build_object(
    'format', 'adhel-mart-full-backup',
    'version', 1,
    'tables', v_tables
  );
end;
$function$;

create function private.import_full_backup(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := (select auth.uid());
  v_role public.app_role;
  v_tables text[] := private.backup_table_list();
  v_profile_cols jsonb := private.backup_profile_columns();
  v_map jsonb := '{}'::jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_name text;
  v_rows jsonb;
  v_raw jsonb;
  v_cols text;
  v_select text;
  v_count integer;
  v_new_id uuid;
  v_profile record;
  v_index integer;
begin
  select role into v_role
  from public.profiles
  where id = v_actor_id
    and is_active;

  if v_role is distinct from 'admin' then
    raise exception using
      errcode = '42501',
      message = 'Only an administrator can restore a backup';
  end if;

  if p_payload ->> 'format' is distinct from 'adhel-mart-full-backup'
    or (p_payload ->> 'version')::integer is distinct from 1
  then
    raise exception using
      errcode = '22023',
      message = 'This is not an Adhel Mart backup this portal can restore';
  end if;

  -- Match the old server's people to this server's accounts by email. The
  -- caller's own row is never rewritten: a backup must not be able to demote
  -- or deactivate the admin who is restoring it. Other rows keep their guard
  -- triggers (owner lock, self-role rules); a refusal there skips the role
  -- copy rather than failing the whole restore.
  for v_profile in
    select
      (entry ->> 'id')::uuid as old_id,
      lower(entry ->> 'email') as email,
      entry ->> 'full_name' as full_name,
      entry ->> 'phone' as phone,
      entry ->> 'role' as role,
      (entry ->> 'is_active')::boolean as is_active
    from jsonb_array_elements(
      coalesce(p_payload -> 'tables' -> 'profiles', '[]'::jsonb)
    ) entry
    where entry ->> 'id' is not null
  loop
    v_new_id := null;
    select u.id into v_new_id
    from auth.users u
    where lower(u.email) = v_profile.email;

    v_map := v_map || jsonb_build_object(
      v_profile.old_id::text,
      coalesce(v_new_id, v_actor_id)::text
    );

    if v_new_id is not null and v_new_id <> v_actor_id then
      begin
        update public.profiles
        set
          full_name = coalesce(v_profile.full_name, full_name),
          phone = coalesce(v_profile.phone, phone),
          role = coalesce(v_profile.role::public.app_role, role),
          is_active = coalesce(v_profile.is_active, is_active)
        where id = v_new_id;
      exception when others then
        null;
      end;
    end if;
  end loop;

  -- Momentary state is not restored, but its rows point at catalog and
  -- profile rows about to be replaced, so it goes first.
  delete from public.shopping_cart_items;
  delete from public.shopping_carts;
  delete from public.scan_events;
  delete from public.live_carts;

  -- Children before parents, with user triggers off so the immutability
  -- guards let the target's ledger be replaced by the backup's.
  for v_index in reverse array_length(v_tables, 1)..1
  loop
    v_name := v_tables[v_index];
    execute format('alter table public.%I disable trigger user', v_name);
    execute format('delete from public.%I', v_name);
  end loop;

  for v_index in 1..array_length(v_tables, 1)
  loop
    v_name := v_tables[v_index];
    v_raw := coalesce(p_payload -> 'tables' -> v_name, '[]'::jsonb);
    v_rows := private.backup_remap_profiles(
      v_raw,
      v_profile_cols -> v_name,
      v_map,
      v_actor_id
    );

    -- A shopper's login belongs to the old server; keep the link only when
    -- the same email already has an account here.
    if v_name = 'customers' then
      select coalesce(
        jsonb_agg(
          jsonb_set(
            entry,
            '{user_id}',
            coalesce(to_jsonb(u.id::text), 'null'::jsonb)
          )
        ),
        '[]'::jsonb
      )
      into v_rows
      from jsonb_array_elements(v_rows) entry
      left join auth.users u on lower(u.email) = lower(entry ->> 'email');
    end if;

    -- Categories reference their parent category; insert them flat, then
    -- reconnect, so the file's row order never matters.
    if v_name = 'categories' then
      select coalesce(jsonb_agg(entry - 'parent_id'), '[]'::jsonb)
      into v_rows
      from jsonb_array_elements(v_rows) entry;
    end if;

    select
      string_agg(quote_ident(a.attname), ', ' order by a.attnum),
      string_agg('r.' || quote_ident(a.attname), ', ' order by a.attnum)
    into v_cols, v_select
    from pg_catalog.pg_attribute a
    where a.attrelid = to_regclass(format('public.%I', v_name))
      and a.attnum > 0
      and not a.attisdropped
      and a.attgenerated = '';

    execute format(
      'insert into public.%I (%s) %s select %s from jsonb_populate_recordset(null::public.%I, $1) r',
      v_name,
      v_cols,
      case when v_name = 'audit_events' then 'overriding system value' else '' end,
      v_select,
      v_name
    ) using v_rows;
    get diagnostics v_count = row_count;
    v_counts := v_counts || jsonb_build_object(v_name, v_count);

    if v_name = 'categories' then
      update public.categories c
      set parent_id = (entry ->> 'parent_id')::uuid
      from jsonb_array_elements(v_raw) entry
      where c.id = (entry ->> 'id')::uuid
        and entry ->> 'parent_id' is not null;
    end if;

    if v_name = 'audit_events' then
      perform setval(
        pg_get_serial_sequence('public.audit_events', 'id'),
        coalesce((select max(id) from public.audit_events), 0) + 1,
        false
      );
    end if;
  end loop;

  for v_index in 1..array_length(v_tables, 1)
  loop
    execute format(
      'alter table public.%I enable trigger user',
      v_tables[v_index]
    );
  end loop;

  return jsonb_build_object('tables', v_counts);
end;
$function$;

create function public.export_full_backup()
returns jsonb
language sql
set search_path to ''
as $function$
  select private.export_full_backup();
$function$;

create function public.import_full_backup(payload jsonb)
returns jsonb
language sql
set search_path to ''
as $function$
  select private.import_full_backup(payload);
$function$;

revoke execute on function private.backup_table_list() from public, anon;
revoke execute on function private.backup_profile_columns() from public, anon;
revoke execute on function private.backup_remap_profiles(jsonb, jsonb, jsonb, uuid)
from public, anon;
revoke execute on function private.export_full_backup() from public, anon;
revoke execute on function private.import_full_backup(jsonb) from public, anon;
revoke execute on function public.export_full_backup() from public, anon;
revoke execute on function public.import_full_backup(jsonb) from public, anon;

grant execute on function private.export_full_backup() to authenticated;
grant execute on function private.import_full_backup(jsonb) to authenticated;
grant execute on function public.export_full_backup() to authenticated, service_role;
grant execute on function public.import_full_backup(jsonb) to authenticated, service_role;
