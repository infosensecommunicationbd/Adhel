import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  ProductReviewPayload,
  SavedProductReviewPayload,
} from "./database.types";

type Client = SupabaseClient<Database>;

export type ProductReview = {
  id: string;
  rating: number;
  body?: string;
  /* A first name at most; the read never returns anything else. */
  author?: string;
  createdAt: string;
};

export type ReviewSummary = {
  average: number;
  count: number;
  /* Index 0 is one star, index 4 is five. */
  histogram: [number, number, number, number, number];
};

function toReview(payload: ProductReviewPayload): ProductReview {
  return {
    id: payload.id,
    rating: Number(payload.rating),
    body: payload.body ?? undefined,
    author: payload.author ?? undefined,
    createdAt: payload.created_at,
  };
}

/* Reading reviews is public: get_product_reviews is granted to anon so a
   shopper who is not signed in still sees what other people said. */
export async function loadProductReviews(
  client: Client,
  productId: string,
): Promise<ProductReview[]> {
  const { data, error } = await client.rpc("get_product_reviews", {
    target_product_id: productId,
  });
  if (error) throw new Error(`Unable to load reviews: ${error.message}`);
  return ((data ?? []) as ProductReviewPayload[]).map(toReview);
}

/* Read from the browser's stored session; no request is made. */
async function hasSession(client: Client): Promise<boolean> {
  const { data } = await client.auth.getSession();
  return Boolean(data.session);
}

/* Whether this session may write one. The database decides — the answer is
   never inferred from the presence of a session, because only an order the
   customer actually received earns the right. */
export async function canReviewProduct(
  client: Client,
  productId: string,
): Promise<boolean> {
  /* A guest can never review, and asking the database on their behalf only
     puts a 401 in the console on every product page. */
  if (!(await hasSession(client))) return false;
  const { data, error } = await client.rpc("can_review_product", {
    target_product_id: productId,
  });
  if (error) return false;
  return data === true;
}

/* The caller's own review, so the form can open on what they already said
   rather than making them rewrite it. The RPC takes no customer argument, so
   it can only ever answer for the session asking. Null covers both "no review
   yet" and "not signed in". */
export async function loadMyProductReview(
  client: Client,
  productId: string,
): Promise<SavedProductReviewPayload | null> {
  if (!(await hasSession(client))) return null;
  const { data, error } = await client.rpc("get_my_product_review", {
    target_product_id: productId,
  });
  if (error) return null;
  return (data as SavedProductReviewPayload | null) ?? null;
}

export async function saveProductReview(
  client: Client,
  productId: string,
  rating: number,
  body?: string,
): Promise<SavedProductReviewPayload> {
  const { data, error } = await client.rpc("save_product_review", {
    target_product_id: productId,
    target_rating: rating,
    target_body: body?.trim() ? body.trim() : null,
  });
  if (error) throw new Error(error.message);
  return data as SavedProductReviewPayload;
}

export async function deleteProductReview(
  client: Client,
  productId: string,
): Promise<void> {
  const { error } = await client.rpc("delete_product_review", {
    target_product_id: productId,
  });
  if (error) throw new Error(error.message);
}

/* The average shown beside the stars is computed from the same list the page
   displays, so the number and the reviews under it can never disagree. */
export function summarizeReviews(
  reviews: readonly ProductReview[],
): ReviewSummary {
  const histogram: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  let total = 0;
  for (const review of reviews) {
    const star = Math.min(5, Math.max(1, Math.round(review.rating)));
    histogram[star - 1] += 1;
    total += review.rating;
  }
  return {
    average: reviews.length ? Math.round((total / reviews.length) * 10) / 10 : 0,
    count: reviews.length,
    histogram,
  };
}
