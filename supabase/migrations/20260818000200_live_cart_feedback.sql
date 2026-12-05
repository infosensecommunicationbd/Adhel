-- The portal reports the outcome of each phone-originated scan or cart
-- command back to the phone: a small event stamped onto the staff row in
-- live_carts ({id, ok, message, code, at}). The phone shows it as a pill
-- ("Added Alu · 1 kg", "No product matches…") instead of guessing from
-- the insert having succeeded. The cart publisher never writes this
-- column, so a snapshot upsert cannot erase a pending event.

begin;

alter table public.live_carts add column last_event jsonb;

commit;
