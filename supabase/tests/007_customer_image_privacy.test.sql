begin;

create extension if not exists pgtap with schema extensions;

select plan(14);

insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
values
  (
    '00000000-0000-0000-0000-000000000000',
    'c1000000-0000-4000-8000-000000000001',
    'authenticated',
    'authenticated',
    'photo-privacy-admin@adhel.local',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Photo Privacy Admin"}'::jsonb,
    now(),
    now()
  ),
  (
    '00000000-0000-0000-0000-000000000000',
    'c1000000-0000-4000-8000-000000000002',
    'authenticated',
    'authenticated',
    'photo-privacy-customer@adhel.local',
    '',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Photo Privacy Customer"}'::jsonb,
    now(),
    now()
  )
on conflict (id) do nothing;

update public.profiles
set role = 'admin', is_active = true
where id = 'c1000000-0000-4000-8000-000000000001';

insert into public.customers (id, full_name, phone, photo_url)
values (
  'c5000000-0000-4000-8000-000000000001',
  'Legacy Portrait Customer',
  '01700000077',
  'https://legacy.example/customer.webp'
)
on conflict (id) do update set
  full_name = excluded.full_name,
  phone = excluded.phone,
  photo_url = excluded.photo_url;

select ok(
  exists (select 1 from storage.buckets where id = 'customer-images'),
  'the customer image bucket exists'
);

select ok(
  not (select public from storage.buckets where id = 'customer-images'),
  'the customer image bucket is private'
);

select is(
  (
    select count(*)
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname like 'customer_images_storage_staff_%'
  ),
  4::bigint,
  'private customer objects have four staff-only policies'
);

select ok(
  to_regprocedure('public.set_customer_photo(text,text)') is null,
  'the name-keyed photo writer no longer exists'
);

select ok(
  to_regprocedure('public.set_customer_photo(uuid,text)') is not null,
  'the stable-ID photo writer exists'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.set_customer_photo(uuid,text)',
    'EXECUTE'
  ),
  'anonymous users cannot write customer photos'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.set_customer_photo(uuid,text)',
    'EXECUTE'
  ),
  'authenticated sessions can reach the staff-gated writer'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.get_customer_photos()',
    'EXECUTE'
  ),
  'anonymous users cannot list customer photos'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.get_customer_photos()',
    'EXECUTE'
  ),
  'authenticated sessions can reach the staff-gated reader'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000002","role":"authenticated"}',
  true
);

select throws_ok(
  $$ select * from public.get_customer_photos() $$,
  '42501',
  'Staff access is required to read customer photos',
  'a customer session cannot read photo references'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}',
  true
);

select is(
  (
    select customer_id
    from public.get_customer_photos()
    where photo_path = 'https://legacy.example/customer.webp'
  ),
  'c5000000-0000-4000-8000-000000000001'::uuid,
  'staff receive the stable ID alongside a preserved legacy URL'
);

select throws_ok(
  $$
    select public.set_customer_photo(
      'c5000000-0000-4000-8000-000000000001',
      'https://new-public.example/customer.webp'
    )
  $$,
  '22023',
  'The customer photo must be an uploaded private object owned by this customer',
  'the new writer rejects public customer-photo URLs'
);

select ok(
  (
    select with_check ilike '%foldername(name)%'
      and with_check ilike '%<> ''customers''%'
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'product_images_storage_manager_insert'
  ),
  'the public bucket rejects new customers-prefix uploads'
);

select like(
  col_description(
    'public.customers'::regclass,
    (
      select attnum
      from pg_attribute
      where attrelid = 'public.customers'::regclass
        and attname = 'photo_url'
    )
  ),
  '%Private customer-images object path%',
  'the schema documents private paths and legacy compatibility'
);

select * from finish();
rollback;
