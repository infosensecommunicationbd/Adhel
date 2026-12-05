begin;

create extension if not exists pgtap with schema extensions;

select plan(7);

select is(
  private.max_stored_sale_quantity('g'),
  999000::numeric,
  'gram-based variants retain the equivalent of the 999 kg ceiling'
);

select is(
  private.max_stored_sale_quantity('ml'),
  999000::numeric,
  'ml-based variants retain the equivalent of the 999 ltr ceiling'
);

select is(
  private.max_stored_sale_quantity('kg'),
  999::numeric,
  'major and discrete units retain the original line ceiling'
);

select like(
  pg_get_functiondef('private.set_cart_item(text,numeric)'::regprocedure),
  '%private.max_stored_sale_quantity%',
  'cart writes enforce the unit-aware ceiling'
);

select like(
  pg_get_functiondef(
    'private.place_order(jsonb,text,text,text,jsonb,text,text,uuid)'::regprocedure
  ),
  '%private.max_stored_sale_quantity%',
  'storefront checkout enforces the unit-aware ceiling'
);

select like(
  pg_get_functiondef(
    'private.create_staff_sale(text,text,text,jsonb,text,jsonb,text,uuid)'::regprocedure
  ),
  '%private.max_stored_sale_quantity%',
  'staff POS enforces the unit-aware ceiling'
);

select like(
  pg_get_functiondef(
    'private.update_staff_order(uuid,text,text,text,text,text,jsonb,uuid)'::regprocedure
  ),
  '%private.max_stored_sale_quantity%',
  'staff order editing enforces the unit-aware ceiling'
);

select * from finish();
rollback;
