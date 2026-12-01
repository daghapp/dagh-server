import { afterEach, describe, expect, it, vi } from "vitest";
import { tourSiteCatalogue } from "../src/seed-data/tour-catalogue.js";
import { uniqueSiteImages } from "../src/seed-data/ghana-tour-site-images-unique.js";
import {
  buildImageProxyUrl,
  getProxyBaseUrl,
  isAllowedImageHost,
  isImageContentType,
} from "../src/helpers/image-proxy.js";
import { optimizeImageUrl } from "../src/helpers/image-url.js";
import {
  getTourSiteFallbackImageUrl,
  resolveTourSiteImageUrl,
} from "../src/helpers/tour-site-image.js";
import { tourPackages } from "../src/seed-data/tour-packages.js";

describe("tour site images", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("gives every catalogue site its own image", () => {
    const images = tourSiteCatalogue
      .map((site) => site.imageUrl)
      .filter((url): url is string => Boolean(url));

    expect(images).toHaveLength(tourSiteCatalogue.length);
    expect(new Set(images).size).toBe(images.length);
  });

  it("applies every unique-image override", () => {
    const byName = new Map(tourSiteCatalogue.map((site) => [site.name, site]));

    for (const [name, image] of Object.entries(uniqueSiteImages)) {
      const site = byName.get(name);
      expect(site, `missing catalogue site: ${name}`).toBeDefined();
      expect(site?.imageUrl).toBe(image.url);
      expect(site?.imageCredit).toBe(image.credit);
    }
  });

  it("proxies Flickr tour images", () => {
    const flickrUrl = "https://live.staticflickr.com/4143/4734840567_6c781ca7e9_b.jpg";
    expect(isAllowedImageHost("live.staticflickr.com")).toBe(true);
    expect(optimizeImageUrl(flickrUrl, 800)).toContain("/media/images?");
  });

  it("does not seed tour packages with a removed cover image", () => {
    const removedCover = "https://images.unsplash.com/photo-1560882344-826acd27c2b2";
    expect(tourPackages.map((tour) => tour.coverImage)).not.toContain(removedCover);
    for (const tour of tourPackages) {
      expect(isAllowedImageHost(new URL(tour.coverImage).hostname)).toBe(true);
    }
  });

  it("never requests a Wikimedia thumbnail wider than the source", () => {
    const source =
      "https://upload.wikimedia.org/wikipedia/commons/thumb/8/83/Lake_Bosumtwi%2C_Ghana.jpg/500px-Lake_Bosumtwi%2C_Ghana.jpg";
    const optimized = new URL(optimizeImageUrl(source, 1200)!);
    expect(optimized.searchParams.get("url")).toContain("/500px-");

    const largeSource =
      "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a7/Elmina_Castle_-_Ghana.jpg/1920px-Elmina_Castle_-_Ghana.jpg";
    const resized = new URL(optimizeImageUrl(largeSource, 800)!);
    expect(resized.searchParams.get("url")).toContain("/960px-");
    expect(resized.searchParams.get("fallback")).toBe(largeSource);
  });

  it("includes the original URL as a proxy fallback only when it changes", () => {
    const source = "https://live.staticflickr.com/4143/4734840567_6c781ca7e9_b.jpg";
    const proxied = new URL(buildImageProxyUrl(source, 800, source));
    expect(proxied.searchParams.has("fallback")).toBe(false);

    const rewritten = new URL(buildImageProxyUrl(`${source}?w=900`, 800, source));
    expect(rewritten.searchParams.get("fallback")).toBe(source);
  });

  it("accepts only real image responses for the proxy cache", () => {
    expect(isImageContentType("image/jpeg")).toBe(true);
    expect(isImageContentType("image/svg+xml; charset=utf-8")).toBe(true);
    expect(isImageContentType("text/html; charset=utf-8")).toBe(false);
    expect(isImageContentType(null)).toBe(false);
  });

  it("supplies a clear image when a tour site has none", () => {
    const fallback = getTourSiteFallbackImageUrl("BEACH");
    expect(isAllowedImageHost(new URL(fallback).hostname)).toBe(true);
    expect(resolveTourSiteImageUrl(null, "BEACH")).toContain("/media/images?");
    expect(resolveTourSiteImageUrl("  ", undefined)).toContain("/media/images?");
    expect(resolveTourSiteImageUrl(null, undefined)).toBe(
      resolveTourSiteImageUrl(null, "HISTORICAL"),
    );
  });

  it("never emits localhost proxy URLs in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("API_URL", "http://localhost:5000");
    vi.stubEnv("RENDER_EXTERNAL_URL", "https://api.example.com");
    expect(getProxyBaseUrl()).toBe("https://api.example.com");

    vi.stubEnv("RENDER_EXTERNAL_URL", "");
    expect(getProxyBaseUrl()).toBe("");
  });
});
