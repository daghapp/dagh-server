import { optimizeImageUrl } from "./image-url.js";

const DEFAULT_FALLBACK_IMAGE =
  "https://upload.wikimedia.org/wikipedia/commons/a/a0/Cape_Coast_Castle%2C_Cape_Coast%2C_Ghana.JPG";

const FALLBACK_IMAGES_BY_CATEGORY: Record<string, string> = {
  NATURE: "https://upload.wikimedia.org/wikipedia/commons/1/16/Kakum.jpg",
  WILDLIFE:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/6/69/Elefant_Ghana.jpg/1920px-Elefant_Ghana.jpg",
  BEACH:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/3/39/Solnedgang_p%C3%A5_Labadi_beach.jpg/1920px-Solnedgang_p%C3%A5_Labadi_beach.jpg",
  HISTORICAL: DEFAULT_FALLBACK_IMAGE,
  HERITAGE: DEFAULT_FALLBACK_IMAGE,
  CULTURAL:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/3/39/Manhyia_Palace_Museum_%28Kumasi%2C_Ghana_2017%29.jpg/1920px-Manhyia_Palace_Museum_%28Kumasi%2C_Ghana_2017%29.jpg",
  RELIGIOUS:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/3/31/Larabanga_Mosque_Ghana.jpg/1920px-Larabanga_Mosque_Ghana.jpg",
  SCENIC: "https://upload.wikimedia.org/wikipedia/commons/e/e7/Wli_Lower_Fall-4.jpg",
  ADVENTURE: "https://upload.wikimedia.org/wikipedia/commons/e/e7/Wli_Lower_Fall-4.jpg",
  URBAN: "https://upload.wikimedia.org/wikipedia/commons/1/15/Kumasi.jpg",
};

export function getTourSiteFallbackImageUrl(category?: string | null): string {
  return FALLBACK_IMAGES_BY_CATEGORY[category ?? ""] || DEFAULT_FALLBACK_IMAGE;
}

export function resolveTourSiteImageUrl(
  imageUrl: string | null | undefined,
  category?: string | null,
  width = 800,
): string {
  const source = imageUrl?.trim() || getTourSiteFallbackImageUrl(category);
  return optimizeImageUrl(source, width) ?? source;
}
