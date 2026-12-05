begin;

-- Settings › Telegram: which chats the bot alerts and listens to, and the
-- two master switches. One private document, edited through admin RPCs by
-- the portal and the MCP alike.
--
-- Chats are never typed in by id. Staff ask the portal for a pairing code,
-- send "/link <code>" to the bot from the chat they want, and the webhook
-- (signed in as the agent's admin account) files the chat here. Order
-- alerts then go to every linked chat with alerts on, and instructions are
-- accepted from every linked chat with agent on. TELEGRAM_CHAT_ID on the
-- server stays an always-on fallback, so nothing stops while this document
-- is empty.

create table if not exists private.telegram_settings (
  id uuid primary key default extensions.gen_random_uuid(),
  alerts_enabled boolean not null default true,
  agent_enabled boolean not null default true,
  chats jsonb not null default '[]'::jsonb,
  pairing_code text,
  pairing_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into private.telegram_settings (id)
select extensions.gen_random_uuid()
where not exists (select 1 from private.telegram_settings);

-- The document as the portal and the MCP read it. An expired pairing code
-- is simply not shown.
create or replace function private.telegram_settings_document()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'alerts_enabled', s.alerts_enabled,
    'agent_enabled', s.agent_enabled,
    'chats', s.chats,
    'pairing_code', case when s.pairing_expires_at > now() then s.pairing_code end,
    'pairing_expires_at', case when s.pairing_expires_at > now() then s.pairing_expires_at end,
    'updated_at', s.updated_at
  )
  from private.telegram_settings s
  order by s.updated_at desc
  limit 1
$$;

-- Chats that receive order alerts: empty when the master switch is off or
-- nothing is linked, in which case the route falls back to the server's
-- TELEGRAM_CHAT_ID.
create or replace function private.telegram_alert_chat_ids()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_agg((chat ->> 'chat_id')::bigint)
    from private.telegram_settings s
    cross join lateral jsonb_array_elements(s.chats) chat
    where s.alerts_enabled
      and coalesce((chat ->> 'alerts')::boolean, false)
      and (chat ->> 'chat_id') ~ '^-?[0-9]+$'
  ), '[]'::jsonb)
$$;

create or replace function private.telegram_alerts_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.alerts_enabled from private.telegram_settings s limit 1), true)
$$;

create or replace function public.get_telegram_settings()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_any_role(array['admin'::public.app_role, 'manager'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin or manager role is required';
  end if;
  return private.telegram_settings_document();
end;
$$;

-- Replaces the switches and the per-chat flags. A chat can be removed here
-- but never added: adding is the pairing code's job, so an id nobody has
-- proven they hold cannot be alerted. linked_at is kept from the stored row.
create or replace function public.save_telegram_settings(content jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_existing jsonb;
  v_chats jsonb := '[]'::jsonb;
  v_entry jsonb;
  v_stored jsonb;
  v_chat_id bigint;
begin
  if not private.has_any_role(array['admin'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin role is required';
  end if;
  if content is null or jsonb_typeof(content) <> 'object' then
    raise exception using errcode = '22023', message = 'Telegram settings must be an object';
  end if;
  if content ? 'chats' and jsonb_typeof(content -> 'chats') <> 'array' then
    raise exception using errcode = '22023', message = 'chats must be an array';
  end if;

  select s.id, s.chats into v_id, v_existing
  from private.telegram_settings s
  order by s.updated_at desc
  limit 1;

  if v_id is null then
    insert into private.telegram_settings default values
    returning id, chats into v_id, v_existing;
  end if;

  for v_entry in
    select value from jsonb_array_elements(coalesce(content -> 'chats', v_existing))
  loop
    if jsonb_typeof(v_entry) <> 'object' or not ((v_entry ->> 'chat_id') ~ '^-?[0-9]+$') then
      raise exception using errcode = '22023', message = 'Every chat needs a numeric chat_id';
    end if;
    v_chat_id := (v_entry ->> 'chat_id')::bigint;

    select value into v_stored
    from jsonb_array_elements(v_existing)
    where (value ->> 'chat_id') = v_chat_id::text
    limit 1;

    if v_stored is null then
      raise exception using
        errcode = '22023',
        message = format('Chat %s is not linked; link it from Telegram with a pairing code', v_chat_id);
    end if;

    v_chats := v_chats || jsonb_build_object(
      'chat_id', v_chat_id,
      'title', left(coalesce(nullif(btrim(v_entry ->> 'title'), ''), v_stored ->> 'title', ''), 80),
      'alerts', coalesce((v_entry ->> 'alerts')::boolean, (v_stored ->> 'alerts')::boolean, true),
      'agent', coalesce((v_entry ->> 'agent')::boolean, (v_stored ->> 'agent')::boolean, true),
      'linked_at', v_stored -> 'linked_at'
    );
  end loop;

  update private.telegram_settings
  set
    alerts_enabled = coalesce((content ->> 'alerts_enabled')::boolean, alerts_enabled),
    agent_enabled = coalesce((content ->> 'agent_enabled')::boolean, agent_enabled),
    chats = v_chats,
    updated_at = now()
  where id = v_id;

  return private.telegram_settings_document();
end;
$$;

-- A six-character code the portal shows; valid for ten minutes, used once.
create or replace function public.telegram_pairing_code()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_code text := upper(substr(replace(extensions.gen_random_uuid()::text, '-', ''), 1, 6));
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if not private.has_any_role(array['admin'::public.app_role, 'manager'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin or manager role is required';
  end if;

  select s.id into v_id
  from private.telegram_settings s
  order by s.updated_at desc
  limit 1;

  if v_id is null then
    insert into private.telegram_settings default values returning id into v_id;
  end if;

  update private.telegram_settings
  set pairing_code = v_code, pairing_expires_at = v_expires, updated_at = now()
  where id = v_id;

  return jsonb_build_object('code', v_code, 'expires_at', v_expires);
end;
$$;

-- Called by the webhook, as the agent's admin account, when a chat sends
-- "/link <code>". A chat linked again keeps one entry, with its flags reset
-- to on.
create or replace function public.telegram_link_chat(
  p_code text,
  p_chat_id bigint,
  p_title text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_chats jsonb;
  v_entry jsonb;
  v_title text := left(coalesce(nullif(btrim(p_title), ''), 'Chat ' || p_chat_id::text), 80);
begin
  if not private.has_any_role(array['admin'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin role is required';
  end if;

  select s.id, s.chats into v_id, v_chats
  from private.telegram_settings s
  where s.pairing_code is not null
    and upper(btrim(coalesce(p_code, ''))) = s.pairing_code
    and s.pairing_expires_at > now()
  order by s.updated_at desc
  limit 1;

  if v_id is null then
    raise exception using
      errcode = 'P0001',
      message = 'That pairing code is wrong or has expired. Get a new one from Settings > Telegram.';
  end if;

  v_entry := jsonb_build_object(
    'chat_id', p_chat_id,
    'title', v_title,
    'alerts', true,
    'agent', true,
    'linked_at', now()
  );

  select coalesce(jsonb_agg(value), '[]'::jsonb) into v_chats
  from jsonb_array_elements(v_chats)
  where (value ->> 'chat_id') <> p_chat_id::text;

  update private.telegram_settings
  set chats = v_chats || v_entry, pairing_code = null, pairing_expires_at = null, updated_at = now()
  where id = v_id;

  return v_entry;
end;
$$;

revoke all on function public.get_telegram_settings() from public, anon;
grant execute on function public.get_telegram_settings() to authenticated;
revoke all on function public.save_telegram_settings(jsonb) from public, anon;
grant execute on function public.save_telegram_settings(jsonb) to authenticated;
revoke all on function public.telegram_pairing_code() from public, anon;
grant execute on function public.telegram_pairing_code() to authenticated;
revoke all on function public.telegram_link_chat(text, bigint, text) from public, anon;
grant execute on function public.telegram_link_chat(text, bigint, text) to authenticated;

-- The alert now names its chats and honours the master switch. These are
-- the bodies installed by 20261112000500 with the two additions.
create or replace function private.order_alert_payload(p_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', 'order_placed',
    'chat_ids', private.telegram_alert_chat_ids(),
    'order', jsonb_build_object(
      'id', o.id,
      'order_number', o.order_number,
      'placed_at', o.created_at,
      'status', o.status,
      'currency', o.currency,
      'subtotal', o.subtotal,
      'discount', o.discount,
      'delivery_fee', o.delivery_fee,
      'total', o.total,
      'coupon_code', o.coupon_code,
      'payment_method', payment.provider,
      'payment_reference', payment.provider_reference,
      'customer', jsonb_build_object(
        'name', coalesce(nullif(o.shipping_address ->> 'recipient_name', ''), c.full_name),
        'phone', coalesce(nullif(o.shipping_address ->> 'phone', ''), c.phone),
        'email', c.email
      ),
      'address', jsonb_build_object(
        'line1', o.shipping_address ->> 'address_line_1',
        'line2', o.shipping_address ->> 'address_line_2',
        'area', o.shipping_address ->> 'area',
        'city', o.shipping_address ->> 'city',
        'postal_code', o.shipping_address ->> 'postal_code'
      ),
      'items', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'name', i.product_name,
            'variant', i.variant_name,
            'sku', i.sku,
            'quantity', i.quantity,
            'unit_price', i.unit_price,
            'line_total', round(i.quantity * i.unit_price, 2)
          )
          order by i.created_at, i.id
        )
        from public.order_items i
        where i.order_id = o.id
      ), '[]'::jsonb),
      'notes', o.notes
    )
  )
  from public.orders o
  join public.customers c on c.id = o.customer_id
  left join lateral (
    select p.provider, p.provider_reference
    from public.payment_intents p
    where p.order_id = o.id
    order by p.created_at desc
    limit 1
  ) payment on true
  where o.id = p_order_id
$$;

create or replace function private.queue_order_alert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.order_source is distinct from 'storefront' then
    return null;
  end if;
  if new.created_at < now() - interval '1 hour' then
    return null;
  end if;
  if not private.telegram_alerts_enabled() then
    return null;
  end if;
  perform private.send_order_alert(private.order_alert_payload(new.id));
  return null;
exception
  when others then
    raise warning 'order alert not queued for order %: %', new.id, sqlerrm;
    return null;
end;
$$;

create or replace function public.send_order_alert_test()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_id bigint;
  v_email text;
begin
  if not private.has_any_role(array['admin'::public.app_role, 'manager'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin or manager role is required';
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = (select auth.uid());

  v_request_id := private.send_order_alert(
    jsonb_build_object(
      'kind', 'test',
      'chat_ids', private.telegram_alert_chat_ids(),
      'requested_by', v_email,
      'at', now()
    )
  );

  if v_request_id is null then
    raise exception using
      errcode = 'P0001',
      message = 'Order alerts are not set up: the database vault has no order_alert_url / order_alert_secret';
  end if;

  return jsonb_build_object('request_id', v_request_id, 'queued_at', now());
end;
$$;

commit;