import { describe, expect, it } from "vitest";
import {
  parseMediaFields,
  resolveMediaForCreate,
  resolveMediaForUpdate,
} from "../src/helpers/media-fields.js";

describe("media-fields", () => {
  it("parses and trims images, videos and mediaUrls", () => {
    expect(
      parseMediaFields({
        images: [" https://cdn.example.com/a.jpg "],
        videos: ["https://cdn.example.com/b.mp4"],
        mediaUrls: ["https://cdn.example.com/c.jpg"],
      }),
    ).toEqual({
      images: ["https://cdn.example.com/a.jpg"],
      videos: ["https://cdn.example.com/b.mp4"],
      mediaUrls: ["https://cdn.example.com/c.jpg"],
    });
  });

  it("rejects non-array and empty-string media values", () => {
    expect(() => parseMediaFields({ images: "https://example.com/a.jpg" })).toThrow(
      "images must be an array of non-empty URL strings",
    );
    expect(() => parseMediaFields({ videos: ["  "] })).toThrow(
      "videos must be an array of non-empty URL strings",
    );
  });

  it("builds a combined mediaUrls list for create", () => {
    expect(
      resolveMediaForCreate({
        images: ["img-1", "img-1"],
        videos: ["vid-1"],
        mediaUrls: ["img-1"],
      }),
    ).toEqual({
      images: ["img-1"],
      videos: ["vid-1"],
      mediaUrls: ["img-1", "vid-1"],
    });
  });

  it("rebuilds mediaUrls on update when only images or videos change", () => {
    expect(
      resolveMediaForUpdate({ images: ["old-img"], videos: ["keep-vid"] }, { images: ["new-img"] }),
    ).toEqual({
      images: ["new-img"],
      mediaUrls: ["new-img", "keep-vid"],
    });
  });
});
