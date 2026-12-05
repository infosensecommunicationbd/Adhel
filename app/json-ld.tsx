import type { JsonLdNode } from "../lib/seo/structured-data";

/* Structured data has to reach the crawler in the first HTML response, so this
   is a plain server component rather than anything mounted after hydration.

   The escape is not decoration: product names and descriptions come from the
   shop's own records, and a name containing "</script>" would otherwise close
   this block and let the rest of the field run as markup. Escaping "<" is what
   keeps a catalog row data rather than code. */
export function JsonLd({ data }: { data: JsonLdNode }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replaceAll("<", "\\u003c"),
      }}
    />
  );
}
