/* Unlike every sibling in this folder, this module carries no "use client"
   directive on purpose. app/page.tsx is a server component and calls
   loadHeroBannerConfig directly so the hero is in the first HTML response; a
   client module imported from a server component resolves to a client
   reference rather than a callable function, and the call would throw. Nothing
   here touches the browser, so it is safe on both sides. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  HeroBannerConfigPayload,
  HeroBannerSlidePayload,
} from "./database.types";

type Client = SupabaseClient<Database>;

export type HeroTextPosition = "left" | "center" | "right";

/* Which way the copy is tinted, not a free colour: the two values map to a
   pair of tuned text/shadow combinations, so artwork can be swapped without
   anyone hand-picking a hex that fails contrast. */
export type HeroTextColor = "light" | "dark";

export type HeroBannerSettings = {
  buttonText: string;
  buttonUrl: string;
  heightDesktop: number;
  heightTablet: number;
  heightMobile: number;
  overlayEnabled: boolean;
  overlayColor: string;
  overlayOpacity: number;
  autoplayEnabled: boolean;
  autoplayInterval: number;
  transitionDuration: number;
  infiniteLoop: boolean;
  pauseOnHover: boolean;
};

export type HeroSlide = {
  id: string;
  imageUrl: string;
  imagePath: string | null;
  heading: string;
  description: string;
  textPosition: HeroTextPosition;
  textColor: HeroTextColor;
  isActive: boolean;
};

export type HeroBannerConfig = {
  settings: HeroBannerSettings;
  slides: HeroSlide[];
};

/* Mirrors the column defaults in 20260727001000_hero_banners.sql. Used before
   the banner has ever been saved, so an unconfigured database still renders a
   working slider. */
export const defaultHeroSettings: HeroBannerSettings = {
  buttonText: "Shop essentials",
  buttonUrl: "#shop",
  heightDesktop: 560,
  heightTablet: 460,
  heightMobile: 380,
  overlayEnabled: false,
  overlayColor: "#0f0f0f",
  overlayOpacity: 0,
  autoplayEnabled: true,
  autoplayInterval: 6000,
  transitionDuration: 600,
  infiniteLoop: true,
  pauseOnHover: true,
};

/* The button URL is typed into the staff portal and rendered straight into
   href, so a javascript: value there would run on click. A same-page fragment,
   an in-site path, or a real http(s) address is accepted; anything else comes
   back empty, which is already the "no button" case.

   Both doors read this one function. They used to carry a copy each and the
   copies disagreed about "#shop" — the default two lines above — so the
   shipped banner rendered with no button at all and reported nothing. */
export function safeHeroButtonUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  /* A fragment cannot execute. It scrolls to a section of the page the button
     is already on, which is what the storefront's own nav links do. */
  if (trimmed.startsWith("#")) return trimmed;
  /* "//host" is protocol-relative and leaves the site, so it is not a path. */
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? trimmed
      : "";
  } catch {
    return "";
  }
}

/* Row shapes are described structurally rather than imported: the generated
   Row types widen text_position to text, and both the RPC payload and a plain
   select need to feed the same mappers. */
type SettingsRowLike = {
  button_text: string;
  button_url: string;
  height_desktop: number;
  height_tablet: number;
  height_mobile: number;
  overlay_enabled: boolean;
  overlay_color: string;
  overlay_opacity: number;
  autoplay_enabled: boolean;
  autoplay_interval_ms: number;
  transition_duration_ms: number;
  infinite_loop: boolean;
  pause_on_hover: boolean;
};

type SlideRowLike = {
  id: string;
  image_url: string;
  image_path: string | null;
  heading: string;
  description: string;
  text_position: string;
  text_color?: string | null;
  is_active: boolean;
};

function toTextPosition(value: string | null | undefined): HeroTextPosition {
  return value === "left" || value === "right" ? value : "center";
}

/* Defaults to light, which is what every slide rendered as before the column
   existed, so a row written by an older client is unchanged on screen. */
function toTextColor(value: string | null | undefined): HeroTextColor {
  return value === "dark" ? "dark" : "light";
}

export function toHeroSettings(
  row: SettingsRowLike | null | undefined,
): HeroBannerSettings {
  if (!row) return defaultHeroSettings;
  return {
    buttonText: row.button_text,
    buttonUrl: row.button_url,
    heightDesktop: row.height_desktop,
    heightTablet: row.height_tablet,
    heightMobile: row.height_mobile,
    overlayEnabled: row.overlay_enabled,
    overlayColor: row.overlay_color,
    overlayOpacity: row.overlay_opacity,
    autoplayEnabled: row.autoplay_enabled,
    autoplayInterval: row.autoplay_interval_ms,
    transitionDuration: row.transition_duration_ms,
    infiniteLoop: row.infinite_loop,
    pauseOnHover: row.pause_on_hover,
  };
}

export function toHeroSlide(row: SlideRowLike): HeroSlide {
  return {
    id: row.id,
    imageUrl: row.image_url,
    imagePath: row.image_path,
    heading: row.heading,
    description: row.description,
    textPosition: toTextPosition(row.text_position),
    textColor: toTextColor(row.text_color),
    isActive: row.is_active,
  };
}

export function toHeroBannerConfig(
  payload: HeroBannerConfigPayload | null | undefined,
): HeroBannerConfig {
  return {
    settings: toHeroSettings(payload?.settings),
    slides: (payload?.slides ?? []).map(toHeroSlide),
  };
}

function toSettingsPayload(settings: HeroBannerSettings) {
  return {
    button_text: settings.buttonText,
    button_url: settings.buttonUrl,
    height_desktop: settings.heightDesktop,
    height_tablet: settings.heightTablet,
    height_mobile: settings.heightMobile,
    overlay_enabled: settings.overlayEnabled,
    overlay_color: settings.overlayColor,
    overlay_opacity: settings.overlayOpacity,
    autoplay_enabled: settings.autoplayEnabled,
    autoplay_interval_ms: settings.autoplayInterval,
    transition_duration_ms: settings.transitionDuration,
    infinite_loop: settings.infiniteLoop,
    pause_on_hover: settings.pauseOnHover,
  };
}

/* sort_order is sent for readability only. The function derives the stored
   order from the array position so the list can never save with gaps. */
function toSlidePayload(slide: HeroSlide, index: number): HeroBannerSlidePayload {
  return {
    id: slide.id,
    image_url: slide.imageUrl,
    image_path: slide.imagePath,
    heading: slide.heading,
    description: slide.description,
    text_position: slide.textPosition,
    text_color: slide.textColor,
    sort_order: index,
    is_active: slide.isActive,
  };
}

/* The shopper's view: active slides only. get_hero_banner_config is granted to
   anon so the banner renders before a session exists. */
export async function loadHeroBannerConfig(
  client: Client,
): Promise<HeroBannerConfig> {
  const { data, error } = await client.rpc("get_hero_banner_config");
  if (error) {
    throw new Error(`Unable to load the hero banner: ${error.message}`);
  }
  return toHeroBannerConfig(data as HeroBannerConfigPayload | null);
}

/* The editor's view. Read straight from the tables rather than through the
   RPC: hero_banner_slides_public_read already returns switched-off slides to
   staff, so no second definer function is needed to see them. */
export async function loadHeroBannerAdmin(
  client: Client,
): Promise<HeroBannerConfig> {
  const [settingsResult, slidesResult] = await Promise.all([
    client.from("hero_banner_settings").select("*").limit(1).maybeSingle(),
    client
      .from("hero_banner_slides")
      .select("*")
      .order("sort_order")
      .order("created_at"),
  ]);

  if (settingsResult.error) {
    throw new Error(
      `Unable to load the hero banner settings: ${settingsResult.error.message}`,
    );
  }
  if (slidesResult.error) {
    throw new Error(
      `Unable to load the hero banner slides: ${slidesResult.error.message}`,
    );
  }

  return {
    settings: toHeroSettings(settingsResult.data),
    slides: (slidesResult.data ?? []).map(toHeroSlide),
  };
}

/* One call replaces the whole banner. The admin saves everything behind a
   single button, and the function is transactional, so a shopper never sees a
   half-applied edit. */
export async function saveHeroBannerConfig(
  client: Client,
  config: HeroBannerConfig,
): Promise<HeroBannerConfig> {
  const { data, error } = await client.rpc("save_hero_banner_config", {
    settings: toSettingsPayload(config.settings),
    slides: config.slides.map(toSlidePayload),
  });
  if (error) {
    throw new Error(`Unable to save the hero banner: ${error.message}`);
  }
  return toHeroBannerConfig(data as HeroBannerConfigPayload | null);
}
