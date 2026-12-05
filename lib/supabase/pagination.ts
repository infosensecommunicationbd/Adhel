import type { PostgrestError } from "@supabase/supabase-js";

type PageResult<T> = {
  data: T[] | null;
  error: PostgrestError | null;
};

export const POSTGREST_IN_FILTER_BATCH_SIZE = 50;

/* Large IN filters can exceed proxy or PostgREST URL limits before the query
   reaches the database. Stable, distinct batches also make concatenated page
   results deterministic for callers that query each batch in sequence. */
export function batchPostgrestFilterValues(
  values: string[],
  batchSize = POSTGREST_IN_FILTER_BATCH_SIZE,
): string[][] {
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new Error("PostgREST filter batch size must be a positive integer");
  }
  const distinct = [...new Set(values.filter(Boolean))].sort();
  const batches: string[][] = [];
  for (let index = 0; index < distinct.length; index += batchSize) {
    batches.push(distinct.slice(index, index + batchSize));
  }
  return batches;
}

/* PostgREST projects commonly cap a response at 1,000 rows. Staff reports and
   exports must not silently treat that server cap as the complete dataset, so
   callers supply the same ordered query with an explicit range for each page. */
export async function loadAllPages<T>(
  label: string,
  loadPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize = 500,
): Promise<T[]> {
  const rows: T[] = [];

  for (let from = 0; ; from += pageSize) {
    const result = await loadPage(from, from + pageSize - 1);
    if (result.error) throw new Error(`${label}: ${result.error.message}`);

    const page = result.data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
