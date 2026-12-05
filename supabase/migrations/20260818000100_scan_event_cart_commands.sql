-- The phone scanner app grows cart controls (step quantity, remove line,
-- switch unit), and those edits ride the same scan_events queue a barcode
-- scan does: the phone inserts a row, every open portal tab receives it,
-- and one tab claims it by delete before applying the edit to its open
-- sale. A row now carries either a scanned code OR a structured command
-- payload — never both. The portal remains the only writer of the sale
-- and of the live_carts mirror; the phone still never touches the catalog.

begin;

alter table public.scan_events alter column code drop not null;

alter table public.scan_events drop constraint if exists scan_events_code_check;

alter table public.scan_events add column payload jsonb;

alter table public.scan_events add constraint scan_events_code_or_payload check (
  (
    payload is null
    and code is not null
    and char_length(code) between 1 and 128
  )
  or (
    payload is not null
    and code is null
    and pg_column_size(payload) <= 512
  )
);

commit;
