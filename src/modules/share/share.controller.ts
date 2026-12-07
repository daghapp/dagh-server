import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import * as deepLinkService from "../deep-links/deep-link.service.js";
import { ok, fail } from "../../helpers/response.js";

const PLAY_STORE_URL =
  process.env.PLAY_STORE_URL?.trim() ||
  "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync";
const APP_STORE_URL = process.env.APP_STORE_URL?.trim() || "";
const APP_SCHEME = process.env.APP_DEEP_LINK_SCHEME?.trim() || "diasporansync";
const API_BASE_URL = (process.env.API_URL || "").replace(/\/$/, "");

type ShareType = "profile" | "event" | "post" | "app";

interface ShareMeta {
  type: ShareType;
  id: string;
  title: string;
  description: string;
  image: string | null;
  url: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isBot(userAgent: string): boolean {
  return /bot|crawler|spider|facebookexternalhit|whatsapp|twitterbot|slackbot|linkedinbot|telegrambot|googlebot/i.test(
    userAgent,
  );
}

async function fetchMeta(type: ShareType, id: string): Promise<ShareMeta | null> {
  const base = API_BASE_URL || "";
  const url = `${base}/share/${type}/${encodeURIComponent(id)}`;
  if (type === "profile") {
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        fullName: true,
        username: true,
        profileImageUrl: true,
        accountStatus: true,
      },
    });
    if (!user || user.accountStatus !== "ACTIVE") return null;
    const name = user.fullName || user.username || "Diaspora Sync member";
    return {
      type,
      id: user.id,
      title: `${name} on Diaspora Sync`,
      description: `View ${name}'s profile on Diaspora Sync.`,
      image: user.profileImageUrl || null,
      url,
    };
  }
  if (type === "post") {
    const video = await prisma.communityVideo.findUnique({
      where: { id },
      select: { id: true, title: true, description: true, thumbnailUrl: true, isPublished: true },
    });
    if (!video || !video.isPublished) return null;
    return {
      type,
      id: video.id,
      title: video.title,
      description: video.description || "Community post on Diaspora Sync",
      image: video.thumbnailUrl || null,
      url,
    };
  }
  if (type === "event") {
    const tour = await prisma.tour_packages.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        shortDescription: true,
        description: true,
        coverImage: true,
      },
    });
    if (!tour) return null;
    return {
      type,
      id: tour.id,
      title: tour.title || "Group event on Diaspora Sync",
      description: tour.shortDescription || tour.description || "Group event on Diaspora Sync",
      image: tour.coverImage || null,
      url,
    };
  }
  return null;
}

function renderHtml(meta: ShareMeta, userAgent: string): string {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const image = meta.image ? escapeHtml(meta.image) : "";
  const deepLink = `${APP_SCHEME}://share/${meta.type}/${meta.id}`;
  const storeUrl = /iPhone|iPad|iPod/i.test(userAgent) ? APP_STORE_URL : PLAY_STORE_URL;
  const bot = isBot(userAgent);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
${image ? `<meta property="og:image" content="${image}">` : ""}
${meta.url ? `<meta property="og:url" content="${escapeHtml(meta.url)}">` : ""}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
${image ? `<meta name="twitter:image" content="${image}">` : ""}
${
  !bot
    ? `<script>
(function(){
  var deepLink = ${JSON.stringify(deepLink)};
  var storeUrl = ${JSON.stringify(storeUrl || "")};
  var started = Date.now();
  window.location.href = deepLink;
  setTimeout(function(){
    if (Date.now() - started < 1600) {
      if (storeUrl) window.location.replace(storeUrl);
    }
  }, 1500);
})();
</script>`
    : ""
}
</head>
<body>
<h1>${title}</h1>
<p>${description}</p>
${image ? `<img src="${image}" alt="${title}" style="max-width:100%">` : ""}
<p><a href="${escapeHtml(deepLink)}">Open in app</a></p>
${storeUrl ? `<p><a href="${escapeHtml(storeUrl)}">Download the app</a></p>` : ""}
</body>
</html>`;
}

export class ShareController {
  async appPreview(req: Request, res: Response) {
    const inviter = String(req.query.inviter || req.query.name || "Someone").trim() || "Someone";
    const token = String(req.query.token || "").trim();
    const title = `${inviter} wants to connect with you on Diaspora Sync 💖`;
    const description =
      "Meet like-minded diaspora singles, build real connections, and unlock exclusive cultural events and travel experiences in Ghana. Download the app and start matching.";
    const userAgent = req.headers["user-agent"] || "";
    const storeUrl = /iPhone|iPad|iPod/i.test(userAgent) ? APP_STORE_URL : PLAY_STORE_URL;
    const url = PLAY_STORE_URL;
    const bot = isBot(userAgent);
    const deepLink = token
      ? `${APP_SCHEME}://deferred?token=${encodeURIComponent(token)}`
      : `${APP_SCHEME}://share/app`;
    const redirectScript =
      !bot && token
        ? `<script>
(function(){
  var deepLink = ${JSON.stringify(deepLink)};
  var storeUrl = ${JSON.stringify(storeUrl || "")};
  var started = Date.now();
  window.location.href = deepLink;
  setTimeout(function(){
    if (Date.now() - started < 1600 && storeUrl) window.location.replace(storeUrl);
  }, 1500);
})();
</script>`
        : "";
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(url)}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
${redirectScript}
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(description)}</p>
${storeUrl ? `<p><a href="${escapeHtml(storeUrl)}">Download the app</a></p>` : ""}
</body>
</html>`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.status(200).send(html);
  }

  async download(req: Request, res: Response) {
    const token = String(req.query.token || "").trim();
    const platform = deepLinkService.detectPlatform(req.headers["user-agent"] || "");
    const storeUrl = token
      ? deepLinkService.buildStoreUrl(platform === "ios" ? "ios" : "android", token)
      : platform === "ios"
        ? deepLinkService.getAppStoreUrl()
        : deepLinkService.getPlayStoreUrl();
    res.setHeader("Cache-Control", "no-store");
    return res.redirect(302, storeUrl || deepLinkService.getPlayStoreUrl());
  }

  async preview(req: Request, res: Response) {
    const type = String(req.params.type) as ShareType;
    const id = String(req.params.id);
    if (!["profile", "event", "post"].includes(type)) {
      return fail(res, 404, "Not found");
    }
    try {
      const meta = await fetchMeta(type as ShareType, id);
      if (!meta) return fail(res, 404, "Not found");
      const html = renderHtml(meta, req.headers["user-agent"] || "");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=300");
      return res.status(200).send(html);
    } catch (error) {
      console.error("[share.preview]", error);
      return fail(res, 500, "Failed to render preview");
    }
  }

  async createLink(req: Request, res: Response) {
    const userId = req.user?.id as string;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { type, id } = req.body as { type?: ShareType; id?: string };
    if (type === "app") {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { fullName: true, username: true, profileImageUrl: true },
      });
      const name = user?.fullName || user?.username || "Diaspora Sync member";
      const smart = await deepLinkService.createSmartLink({
        type: "app",
        id: userId,
        inviterId: userId,
        inviterName: name,
      });
      return ok(res, {
        shareUrl: smart.shareUrl,
        title: `${name} wants to connect with you on Diaspora Sync 💖`,
        imageUrl: user?.profileImageUrl || null,
        token: smart.token,
        deepLink: smart.deepLink,
        deferredDeepLink: smart.deferredDeepLink,
        storeUrl: smart.storeUrl,
        playStoreUrl: smart.playStoreUrl,
        appStoreUrl: smart.appStoreUrl,
      });
    }
    if (!type || !id || !["profile", "event", "post"].includes(type)) {
      return fail(res, 400, "Invalid type or id");
    }
    const meta = await fetchMeta(type, id);
    if (!meta) return fail(res, 404, "Not found");
    const smart = await deepLinkService.createSmartLink({ type, id, inviterId: userId });
    return ok(res, {
      shareUrl: meta.url,
      title: meta.title,
      imageUrl: meta.image,
      token: smart.token,
      deepLink: smart.deepLink,
      deferredDeepLink: smart.deferredDeepLink,
      storeUrl: smart.storeUrl,
      playStoreUrl: smart.playStoreUrl,
      appStoreUrl: smart.appStoreUrl,
    });
  }
}
