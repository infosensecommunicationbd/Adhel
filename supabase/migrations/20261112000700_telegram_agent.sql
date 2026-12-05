begin;

-- Telegram shop agent: the owner's messages to the bot run the MCP tools.
--
-- Two small private tables back the webhook. One remembers which Telegram
-- update ids have been handled: Telegram re-sends an update when a webhook
-- is slow to answer, and a retry must not run the same instruction twice.
-- The other keeps the recent conversation, so "cancel it" can refer to the
-- order named a message earlier. Neither table is reachable through the API;
-- the admin-only functions below are the only way in, and the agent signs
-- in as a real admin account so every change it makes is attributed to it.
--
-- Rows are few (one per message) and are read through a one-day window, so
-- there is no housekeeping here yet.

create table if not exists private.telegram_agent_updates (
  update_id bigint primary key,
  chat_id bigint not null,
  received_at timestamptz not null default now()
);

create table if not exists private.telegram_agent_turns (
  id bigint generated always as identity primary key,
  chat_id bigint not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists telegram_agent_turns_chat_idx
  on private.telegram_agent_turns (chat_id, created_at desc);

-- True the first time an update id is seen, false on every retry.
create or replace function public.telegram_agent_claim_update(
  p_update_id bigint,
  p_chat_id bigint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  if not private.has_any_role(array['admin'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin role is required';
  end if;

  insert into private.telegram_agent_updates (update_id, chat_id)
  values (p_update_id, p_chat_id)
  on conflict (update_id) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted = 1;
end;
$$;

-- The last turns of one chat from the past day, oldest first, the way the
-- model reads them.
create or replace function public.telegram_agent_history(
  p_chat_id bigint,
  p_limit integer default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_any_role(array['admin'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin role is required';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object('role', t.role, 'content', t.content, 'at', t.created_at)
      order by t.created_at, t.id
    )
    from (
      select turn.id, turn.role, turn.content, turn.created_at
      from private.telegram_agent_turns turn
      where turn.chat_id = p_chat_id
        and turn.created_at > now() - interval '1 day'
      order by turn.created_at desc, turn.id desc
      limit greatest(1, least(coalesce(p_limit, 20), 50))
    ) t
  ), '[]'::jsonb);
end;
$$;

create or replace function public.telegram_agent_record_turn(
  p_chat_id bigint,
  p_role text,
  p_content text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_any_role(array['admin'::public.app_role]) then
    raise exception using errcode = '42501', message = 'An admin role is required';
  end if;
  if p_role not in ('user', 'assistant') then
    raise exception using errcode = '22023', message = 'role must be user or assistant';
  end if;

  insert into private.telegram_agent_turns (chat_id, role, content)
  values (p_chat_id, p_role, left(coalesce(p_content, ''), 8000));
end;
$$;

revoke all on function public.telegram_agent_claim_update(bigint, bigint) from public, anon;
grant execute on function public.telegram_agent_claim_update(bigint, bigint) to authenticated;

revoke all on function public.telegram_agent_history(bigint, integer) from public, anon;
grant execute on function public.telegram_agent_history(bigint, integer) to authenticated;

revoke all on function public.telegram_agent_record_turn(bigint, text, text) from public, anon;
grant execute on function public.telegram_agent_record_turn(bigint, text, text) to authenticated;

commit;
