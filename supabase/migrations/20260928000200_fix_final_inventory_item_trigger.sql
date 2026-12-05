begin;

-- private.prevent_final_inventory_item_change guards two tables with one
-- function. Each guard was written as `tg_table_name = '…' and exists (…
-- old.<column> …)`, and PL/pgSQL prepares the whole boolean as one SQL
-- expression, so the return_items branch referenced `old.return_id` while the
-- trigger was firing for a stock_count_items row — "record old has no field
-- return_id". post_physical_count updates stock_count_items after moving the
-- stock, so every physical count posted from the portal failed at that step
-- and rolled back. The table check is now the outer `if`, so each field
-- reference is only ever compiled against the row that owns it.
--
-- The parent-table twin, prevent_final_inventory_record_change, fails the
-- same way one step later: `tg_table_name = 'returns' and old.status =
-- 'completed'` is compiled against a stock_counts row, whose status is the
-- stock_count_status enum, and 'completed' is not one of its values. Each
-- status is compared as text inside its own table branch.
--
-- Installed bodies were fetched with pg_get_functiondef before this rewrite;
-- only the branch structure changes.
create or replace function private.prevent_final_inventory_record_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'stock_counts' then
    if old.status::text = 'posted' then
      raise exception using errcode = '55000', message = 'Posted stock counts are immutable';
    end if;
  elsif tg_table_name = 'returns' then
    if old.status::text = 'completed' then
      raise exception using errcode = '55000', message = 'Completed returns are immutable';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

create or replace function private.prevent_final_inventory_item_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'stock_count_items' then
    if exists (
      select 1
      from public.stock_counts
      where id = old.stock_count_id
        and status = 'posted'
    ) then
      raise exception using errcode = '55000', message = 'Posted stock-count items are immutable';
    end if;
  elsif tg_table_name = 'return_items' then
    if exists (
      select 1
      from public.returns
      where id = old.return_id
        and status = 'completed'
    ) then
      raise exception using errcode = '55000', message = 'Completed return items are immutable';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

commit;
