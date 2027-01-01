import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import * as deepLinkService from "../deep-links/deep-link.service.js";
import { ok, fail } from "../../helpers/response.js";
import { getClientPlatform } from "../../helpers/client-platform.js";
import { CANONICAL_PUBLIC_ORIGIN } from "../../config/public-url.js";
import { curatedItemsFromBrief, type CuratedBriefItem } from "../daily-brief/curated-content.js";

const PLAY_STORE_URL = deepLinkService.getPlayStoreUrl();
const APP_STORE_URL = deepLinkService.getAppStoreUrl();
const APP_SCHEME = process.env.APP_DEEP_LINK_SCHEME?.trim() || "diasporansync";
const API_BASE_URL = (process.env.API_URL || CANONICAL_PUBLIC_ORIGIN).replace(/\/$/, "");

type ShareType = deepLinkService.ShareType;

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
    // Member-authored posts (ContentPost) carry scraped link-preview metadata.
    // Fall back to the legacy admin-managed CommunityVideo cards for ids that
    // are not content posts, so existing shared links keep working.
    const contentPost = await prisma.contentPost.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        body: true,
        status: true,
        previewTitle: true,
        previewDescription: true,
        previewImage: true,
        previewSiteName: true,
        images: true,
        videos: true,
        mediaUrls: true,
      },
    });
    if (contentPost) {
      if (contentPost.status !== "APPROVED") return null;
      const firstLine =
        contentPost.body
          .split(/\r?\n/)
          .find((line) => line.trim())
          ?.trim() ?? "";
      const fallbackTitle = firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine;
      const rawDescription = contentPost.previewDescription || contentPost.body.trim();
      const description =
        rawDescription.length > 240 ? `${rawDescription.slice(0, 239).trimEnd()}…` : rawDescription;
      return {
        type,
        id: contentPost.id,
        title:
          contentPost.title || contentPost.previewTitle || fallbackTitle || "Post on Diaspora Sync",
        description: description || "Post on Diaspora Sync",
        image:
          contentPost.previewImage ||
          contentPost.images?.[0] ||
          contentPost.mediaUrls?.[0] ||
          contentPost.videos?.[0] ||
          null,
        url,
      };
    }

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
  if (type === "community-event") {
    const event = await prisma.event.findFirst({
      where: { isPublished: true, OR: [{ id }, { slug: id }] },
      select: {
        id: true,
        title: true,
        description: true,
        imageUrl: true,
      },
    });
    if (!event) return null;
    return {
      type,
      id: event.id,
      title: event.title || "Community event on Diaspora Sync",
      description: event.description || "Community event on Diaspora Sync",
      image: event.imageUrl || null,
      url,
    };
  }
  if (type === "webinar") {
    const webinar = await prisma.webinar.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        description: true,
      },
    });
    if (!webinar) return null;
    return {
      type,
      id: webinar.id,
      title: webinar.title || "Webinar on Diaspora Sync",
      description: webinar.description || "Webinar on Diaspora Sync",
      image: null,
      url,
    };
  }
  if (type === "campaign") {
    const campaign = await prisma.campaign.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        goalAmount: true,
        raisedAmount: true,
        currency: true,
        collectionDetails: true,
      },
    });
    if (!campaign) return null;
    // Drafts/cancelled campaigns are not public share targets.
    if (!["LIVE", "PAUSED", "COMPLETED"].includes(String(campaign.status))) return null;
    const details =
      campaign.collectionDetails && typeof campaign.collectionDetails === "object"
        ? (campaign.collectionDetails as Record<string, unknown>)
        : {};
    const imageCandidate =
      details.imageUrl ?? details.coverImage ?? details.image ?? details.heroImage ?? null;
    const image =
      typeof imageCandidate === "string" && imageCandidate.trim() ? imageCandidate.trim() : null;
    const goal = Number(campaign.goalAmount);
    const raised = Number(campaign.raisedAmount);
    const progress =
      Number.isFinite(goal) && goal > 0 && Number.isFinite(raised)
        ? `${campaign.currency} ${raised.toLocaleString("en-US")} raised of ${campaign.currency} ${goal.toLocaleString("en-US")} goal`
        : null;
    return {
      type,
      id: campaign.id,
      title: campaign.title || "Crowdfunding campaign on Diaspora Sync",
      description: campaign.description || progress || "Crowdfunding campaign on Diaspora Sync",
      image,
      url,
    };
  }
  return null;
}

type DailyBriefRow = {
  id: string;
  date: Date;
  title: string;
  summary: string;
  sourceIds: string[];
  items: unknown;
  status: string;
  publishedAt: Date | null;
};

function briefDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Resolve a published daily brief by its date (YYYY-MM-DD). Briefs are keyed by
 * date, so the public share link stays short and human-readable.
 */
async function fetchBrief(identifier: string): Promise<DailyBriefRow | null> {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const date = new Date(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) return null;
    const brief = await prisma.dailyBrief.findUnique({ where: { date } });
    return brief && brief.status === "PUBLISHED" ? (brief as DailyBriefRow) : null;
  }
  const brief = await prisma.dailyBrief.findUnique({ where: { id: trimmed } });
  return brief && brief.status === "PUBLISHED" ? (brief as DailyBriefRow) : null;
}

function briefItems(brief: DailyBriefRow): CuratedBriefItem[] {
  return curatedItemsFromBrief(brief.sourceIds, brief.summary, brief.items);
}

function briefImage(brief: DailyBriefRow): string | null {
  return briefItems(brief).find((item) => item.imageUrl)?.imageUrl ?? null;
}

function briefDescription(brief: DailyBriefRow): string {
  const text = brief.summary
    .split("\n")
    .map((line) => line.replace(/^-\s*/, "").trim())
    .filter(Boolean)
    .join(" · ");
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

function renderSummaryHtml(summary: string): string {
  const lines = summary
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let html = "";
  let listOpen = false;
  for (const line of lines) {
    if (line.startsWith("- ")) {
      if (!listOpen) {
        html += "<ul>";
        listOpen = true;
      }
      html += `<li>${escapeHtml(line.slice(2))}</li>`;
    } else {
      if (listOpen) {
        html += "</ul>";
        listOpen = false;
      }
      html += `<p class="lead">${escapeHtml(line)}</p>`;
    }
  }
  if (listOpen) html += "</ul>";
  return html;
}

/**
 * Public, readable page for a daily brief. Unlike the profile/post previews this
 * does not bounce straight into the app — anyone with the link can read the
 * digest in a browser, while still offering an "Open in app" button.
 */
function renderBriefHtml(brief: DailyBriefRow, userAgent: string): string {
  const dateStr = briefDateString(brief.date);
  const title = brief.title || `Daily Brief — ${dateStr}`;
  const description = briefDescription(brief);
  const image = briefImage(brief);
  const url = `${API_BASE_URL}/share/brief/${dateStr}`;
  const deepLink = `${APP_SCHEME}://share/brief/${encodeURIComponent(dateStr)}`;
  const storeUrl = /iPhone|iPad|iPod/i.test(userAgent) ? APP_STORE_URL : PLAY_STORE_URL;
  const items = briefItems(brief);
  const cards = items
    .map(
      (item) => `<article class="card">
  ${item.imageUrl ? `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" loading="lazy">` : ""}
  <div class="card-body">
    <h2>${escapeHtml(item.title)}</h2>
    ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ""}
  </div>
</article>`,
    )
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Diaspora Sync">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(url)}">
${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ""}
<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
${image ? `<meta name="twitter:image" content="${escapeHtml(image)}">` : ""}
<link rel="canonical" href="${escapeHtml(url)}">
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; background: #f6f5f2; color: #1c1b19; }
  .wrap { max-width: 680px; margin: 0 auto; padding: 32px 20px 56px; }
  .brand { font-size: 13px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #b25f08; }
  h1 { font-size: 28px; line-height: 1.2; margin: 12px 0 8px; }
  .date { color: #6b6963; font-size: 14px; margin-bottom: 20px; }
  .lead { font-size: 17px; color: #33312e; }
  ul { padding-left: 20px; }
  li { margin: 6px 0; }
  .card { background: #fff; border-radius: 14px; overflow: hidden; margin: 16px 0; box-shadow: 0 6px 20px rgba(0,0,0,.06); }
  .card img { width: 100%; height: 200px; object-fit: cover; display: block; }
  .card-body { padding: 16px 18px; }
  .card h2 { font-size: 18px; margin: 0 0 6px; }
  .card p { margin: 0; color: #55524d; }
  .cta { margin-top: 28px; display: flex; flex-wrap: wrap; gap: 12px; }
  .cta a { display: inline-block; padding: 14px 26px; border-radius: 30px; font-weight: 700; text-decoration: none; }
  .open { background: #d9750b; color: #fff; }
  .download { background: #1c1b19; color: #fff; }
  @media (prefers-color-scheme: dark) {
    body { background: #16150f; color: #f3f1ea; }
    .lead { color: #d8d5cc; }
    .card { background: #221f19; }
    .card p { color: #bdb9af; }
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="brand">Diaspora Sync · Daily Brief</div>
  <h1>${escapeHtml(title)}</h1>
  <div class="date">${escapeHtml(dateStr)}</div>
  ${renderSummaryHtml(brief.summary)}
  ${cards}
  <div class="cta">
    <a class="open" href="${escapeHtml(deepLink)}">Open in app</a>
    ${storeUrl ? `<a class="download" href="${escapeHtml(storeUrl)}">Get the app</a>` : ""}
  </div>
</div>
</body>
</html>`;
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
    if (type === "brief") {
      try {
        const brief = await fetchBrief(id);
        if (!brief) return fail(res, 404, "Not found");
        const html = renderBriefHtml(brief, req.headers["user-agent"] || "");
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "public, max-age=300");
        return res.status(200).send(html);
      } catch (error) {
        console.error("[share.brief]", error);
        return fail(res, 500, "Failed to render brief");
      }
    }
    if (!deepLinkService.PUBLIC_SHARE_TYPES.includes(type)) {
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
        platform: getClientPlatform(req),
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
    if (type === "brief") {
      if (!id) return fail(res, 400, "Invalid type or id");
      const brief = await fetchBrief(id);
      if (!brief) return fail(res, 404, "Not found");
      const dateStr = briefDateString(brief.date);
      return ok(res, {
        shareUrl: `${API_BASE_URL}/share/brief/${dateStr}`,
        title: brief.title,
        imageUrl: briefImage(brief),
        deepLink: `${APP_SCHEME}://share/brief/${encodeURIComponent(dateStr)}`,
        storeUrl: deepLinkService.getPlayStoreUrl(),
        playStoreUrl: deepLinkService.getPlayStoreUrl(),
        appStoreUrl: deepLinkService.getAppStoreUrl(),
      });
    }
    if (!type || !id || !deepLinkService.isShareType(type)) {
      return fail(res, 400, "Invalid type or id");
    }
    const meta = await fetchMeta(type, id);
    if (!meta) return fail(res, 404, "Not found");
    const smart = await deepLinkService.createSmartLink({
      type,
      id,
      inviterId: userId,
      platform: getClientPlatform(req),
    });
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
