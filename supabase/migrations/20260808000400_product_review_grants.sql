/* Lock the review functions to the roles that should reach them.

   Two defaults conspire here. PostgreSQL grants EXECUTE on a new function to
   PUBLIC, and Supabase adds default privileges that grant EXECUTE to anon,
   authenticated, and service_role on every function created in public. So the
   grants in 20260808000200 and 20260808000300 added nothing: anon could call
   all five, and revoking from PUBLIC alone would not have taken it away,
   because the anon grant is its own entry in the ACL.

   No data was ever exposed — save_product_review and delete_product_review
   check auth.uid() before they touch the table, and both refuse an anonymous
   caller with the same 42501 a missing grant raises, which is exactly why the
   gap was easy to miss. A guard inside a function is the second line of
   defence, not the first. */

revoke all on function public.get_product_reviews(uuid) from public;
revoke all on function public.can_review_product(uuid) from public;
revoke all on function public.save_product_review(uuid, integer, text) from public;
revoke all on function public.delete_product_review(uuid) from public;
revoke all on function public.get_my_product_review(uuid) from public;

/* The explicit anon entry the default privileges added has to go separately. */
revoke execute on function public.save_product_review(uuid, integer, text) from anon;
revoke execute on function public.delete_product_review(uuid) from anon;
revoke execute on function public.get_my_product_review(uuid) from anon;

/* Reading is public: the storefront shows reviews before a shopper signs in,
   and can_review_product answers a plain false for a session with no account. */
grant execute on function public.get_product_reviews(uuid) to anon, authenticated;
grant execute on function public.can_review_product(uuid) to anon, authenticated;

/* Writing, and reading your own review back, need a real session. */
grant execute on function public.save_product_review(uuid, integer, text) to authenticated;
grant execute on function public.delete_product_review(uuid) to authenticated;
grant execute on function public.get_my_product_review(uuid) to authenticated;
