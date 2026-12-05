/* A shopper editing their own review.

   20260808000200 gave the table an owner-read policy, but the storefront reads
   through typed RPCs rather than the table, so the form had no way to find the
   review it was about to overwrite: a returning reviewer met an empty form and
   only discovered they were editing after saving. This returns the caller's own
   review and nothing else — it takes no customer argument, so it cannot be
   pointed at anybody else's. */

create or replace function public.get_my_product_review(target_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when r.id is null then null
    else jsonb_build_object(
      'id', r.id,
      'rating', r.rating,
      'body', r.body,
      'created_at', r.created_at
    )
  end
  from (select private.current_customer_id() as customer_id) me
  left join public.product_reviews r
    on r.product_id = target_product_id
   and r.customer_id = me.customer_id;
$$;

grant execute on function public.get_my_product_review(uuid) to authenticated;
