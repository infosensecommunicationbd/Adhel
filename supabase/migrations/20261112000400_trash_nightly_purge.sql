-- Nightly purge of the trash, so a row never outlives its 30 days by more
-- than a day even if nobody opens the trash (list_trash purges on read as
-- well). pg_cron runs inside the database as postgres, which owns the
-- private functions, so no key and no external scheduler is involved.
-- 21:20 UTC is 03:20 in Dhaka, the shop's quietest hour.
create extension if not exists pg_cron;

grant usage on schema cron to postgres;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'purge-expired-trash') then
    perform cron.unschedule('purge-expired-trash');
  end if;
  perform cron.schedule(
    'purge-expired-trash',
    '20 21 * * *',
    'select private.purge_expired_trash()'
  );
end
$$;
