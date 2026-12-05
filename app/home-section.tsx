"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ProductCard } from "./product-card";
import type { Product } from "./data";
import type { HomepageSection } from "../lib/supabase/homepage-sections";

/* One merchandised row: a title the admin writes, then the shop's own product
   cards on a horizontal rail.
 *
 * ProductCard is used exactly as the main grid uses it, with no extra props and
 * no wrapper that would change its box, so a card here behaves and measures
 * identically to one under "Popular essentials" — same discount tag, stock pill,
 * stretched link, and Add button. */
export function HomeSection({
  section,
  products,
}: {
  section: HomepageSection;
  products: Product[];
}) {
  const track = useRef<HTMLDivElement>(null);
  const [canScrollBack, setCanScrollBack] = useState(false);
  const [canScrollOn, setCanScrollOn] = useState(false);

  /* A rail that already fits would otherwise show two dead arrows, and the last
     page of a rail that does not fit would show a live one that does nothing.
     Measured rather than derived from the product count, because how many cards
     fit is a question only the current breakpoint can answer. */
  const measure = useCallback(() => {
    const element = track.current;
    if (!element) return;
    const remaining =
      element.scrollWidth - element.clientWidth - element.scrollLeft;
    setCanScrollBack(element.scrollLeft > 1);
    setCanScrollOn(remaining > 1);
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure, products.length]);

  /* Paging by the measured card width keeps the arrows in step with whatever
     the responsive breakpoints are showing, so no card count is hard-coded.
     The gap matches .home-section-track, which matches .product-grid. */
  function slideProducts(direction: 1 | -1) {
    const element = track.current;
    if (!element) return;
    const card = element.firstElementChild as HTMLElement | null;
    const step = card ? card.offsetWidth + 16 : element.clientWidth;
    element.scrollBy({ left: step * direction, behavior: "smooth" });
  }

  return (
    <section className="home-section" data-align={section.titleAlignment}>
      <div className="container">
        <div className="home-section-heading">
          <h2 className="home-section-title">{section.title}</h2>
          <div className="home-section-nav">
            <button
              type="button"
              className="category-nav"
              disabled={!canScrollBack}
              onClick={() => slideProducts(-1)}
              aria-label={`Show previous products in ${section.title}`}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              className="category-nav"
              disabled={!canScrollOn}
              onClick={() => slideProducts(1)}
              aria-label={`Show more products in ${section.title}`}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
        <div className="home-section-track" ref={track} onScroll={measure}>
          {products.map((product) => (
            <ProductCard product={product} key={product.id} />
          ))}
        </div>
      </div>
    </section>
  );
}
