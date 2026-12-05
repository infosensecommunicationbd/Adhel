-- Vendor branding. logo_url identifies the vendor itself; brand_images holds
-- images of the companies whose products the vendor carries, as a jsonb array
-- of { "name": text, "url": text } entries so a caption can ride along with
-- each image without another table.
alter table public.suppliers
  add column if not exists logo_url text,
  add column if not exists brand_images jsonb not null default '[]'::jsonb;

comment on column public.suppliers.logo_url is
  'Vendor logo shown on the staff portal vendor cards and detail view.';
comment on column public.suppliers.brand_images is
  'Array of {name, url} images for the brands this vendor carries.';
