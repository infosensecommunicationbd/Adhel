import assert from "node:assert/strict";
import test from "node:test";
import {
  fromHeroDraft,
  heroDraftEquals,
  toHeroDraft,
  validateHeroBanner,
} from "../app/staff-portal/admin-data.ts";
import { safeHeroButtonUrl } from "../lib/supabase/hero-banner.ts";
import { heroBannerFixture } from "./fixtures/staff-editor-fixtures.ts";

const noUploads = new Set();

function draftWith(changes) {
  const draft = toHeroDraft(heroBannerFixture);
  return {
    settings: { ...draft.settings, ...(changes.settings ?? {}) },
    slides: changes.slides ?? draft.slides,
  };
}

test("a saved banner reports no problems", () => {
  const errors = validateHeroBanner(toHeroDraft(heroBannerFixture), noUploads);
  assert.deepEqual(errors, {});
});

test("a slide needs a background image and a heading", () => {
  const draft = draftWith({
    slides: [
      {
        id: "slide-1",
        imageUrl: "",
        imagePath: null,
        heading: "   ",
        description: "",
        textPosition: "center",
        isActive: true,
      },
    ],
  });

  const errors = validateHeroBanner(draft, noUploads);
  assert.equal(errors["slide.slide-1.imageUrl"], "Add a background image.");
  assert.equal(errors["slide.slide-1.heading"], "Add a heading.");
});

/* The file is only uploaded when Save runs, so a slide holding one is complete
   even though its stored URL is still empty. */
test("an image chosen but not yet uploaded satisfies the image requirement", () => {
  const draft = draftWith({
    slides: [
      {
        id: "slide-1",
        imageUrl: "",
        imagePath: null,
        heading: "Fresh picks",
        description: "",
        textPosition: "left",
        isActive: true,
      },
    ],
  });

  const errors = validateHeroBanner(draft, new Set(["slide-1"]));
  assert.equal(errors["slide.slide-1.imageUrl"], undefined);
  assert.deepEqual(errors, {});
});

test("the button needs both halves, or neither", () => {
  const missingUrl = validateHeroBanner(
    draftWith({ settings: { buttonText: "Shop now", buttonUrl: "" } }),
    noUploads,
  );
  assert.equal(missingUrl["settings.buttonUrl"], "Add where the button should go.");

  const missingText = validateHeroBanner(
    draftWith({ settings: { buttonText: "", buttonUrl: "/shop" } }),
    noUploads,
  );
  assert.equal(missingText["settings.buttonText"], "Add the text for the button.");

  const noButton = validateHeroBanner(
    draftWith({ settings: { buttonText: "", buttonUrl: "" } }),
    noUploads,
  );
  assert.deepEqual(noButton, {});
});

/* type="url" would reject these, which is why the field is plain text. */
/* The portal accepted a link the banner then refused to render, which is how
   the shipped "#shop" default reached the storefront as no button at all and a
   dead band of empty banner. The two carry the rule separately — admin-data is
   loaded by this runner and cannot resolve an extensionless value import — so
   the agreement is asserted here rather than assumed. */
test("every link the portal accepts is a link the banner renders", () => {
  const usable = ["#shop", "/products", "https://adhel.example/sale"];
  const unusable = ["shop.html", "javascript:alert(1)", "//evil.example", " "];

  for (const buttonUrl of usable) {
    assert.equal(safeHeroButtonUrl(buttonUrl), buttonUrl, buttonUrl);
  }
  for (const buttonUrl of unusable) {
    assert.equal(safeHeroButtonUrl(buttonUrl), "", buttonUrl);
  }
  for (const buttonUrl of [...usable, ...unusable]) {
    const errors = validateHeroBanner(
      draftWith({ settings: { buttonText: "Shop", buttonUrl } }),
      noUploads,
    );
    assert.equal(
      errors["settings.buttonUrl"] === undefined,
      safeHeroButtonUrl(buttonUrl) !== "",
      buttonUrl,
    );
  }
});

test("a fragment or a path is an acceptable button link", () => {
  for (const buttonUrl of ["#shop", "/products", "https://adhel.example/sale"]) {
    const errors = validateHeroBanner(
      draftWith({ settings: { buttonText: "Shop", buttonUrl } }),
      noUploads,
    );
    assert.equal(errors["settings.buttonUrl"], undefined, buttonUrl);
  }

  const rejected = validateHeroBanner(
    draftWith({ settings: { buttonText: "Shop", buttonUrl: "shop.html" } }),
    noUploads,
  );
  assert.ok(rejected["settings.buttonUrl"]);
});

test("heights outside the supported range are rejected", () => {
  const errors = validateHeroBanner(
    draftWith({ settings: { heightDesktop: "80", heightMobile: "" } }),
    noUploads,
  );
  assert.ok(errors["settings.heightDesktop"]);
  assert.ok(errors["settings.heightMobile"]);
  assert.equal(errors["settings.heightTablet"], undefined);
});

test("a transition cannot outlast the autoplay interval it runs inside", () => {
  const stuttering = validateHeroBanner(
    draftWith({
      settings: {
        autoplayEnabled: true,
        autoplayInterval: "2000",
        transitionDuration: "2500",
      },
    }),
    noUploads,
  );
  assert.match(
    stuttering["settings.transitionDuration"],
    /shorter than the autoplay interval/,
  );

  /* With autoplay off there is no interval to outlast. */
  const parked = validateHeroBanner(
    draftWith({
      settings: {
        autoplayEnabled: false,
        autoplayInterval: "2000",
        transitionDuration: "2500",
      },
    }),
    noUploads,
  );
  assert.equal(parked["settings.transitionDuration"], undefined);
});

test("reordering slides counts as an unsaved change", () => {
  const baseline = toHeroDraft(heroBannerFixture);
  const reordered = {
    settings: baseline.settings,
    slides: [...baseline.slides].reverse(),
  };

  assert.equal(heroDraftEquals(baseline, baseline), true);
  assert.equal(heroDraftEquals(baseline, reordered), false);
});

test("editing a field and undoing it leaves the draft unchanged", () => {
  const baseline = toHeroDraft(heroBannerFixture);
  const typed = draftWith({ settings: { buttonText: "Shop essentials!" } });
  const undone = draftWith({ settings: { buttonText: "Shop essentials" } });

  assert.equal(heroDraftEquals(baseline, typed), false);
  assert.equal(heroDraftEquals(baseline, undone), true);
});

test("the draft round-trips back to the stored shape", () => {
  const restored = fromHeroDraft(toHeroDraft(heroBannerFixture));
  assert.deepEqual(restored, heroBannerFixture);
});

/* Numbers are held as strings while editing so a cleared field does not snap
   to 0. An empty one falls back to the shipped default at save. */
test("a cleared number falls back to its default rather than to zero", () => {
  const restored = fromHeroDraft(
    draftWith({ settings: { heightDesktop: "", autoplayInterval: "" } }),
  );
  assert.equal(restored.settings.heightDesktop, 560);
  assert.equal(restored.settings.autoplayInterval, 6000);
});
