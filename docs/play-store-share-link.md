# Play Store Listing Link (Android Share Fallback)

The Android fallback URL used when sharing profiles/events/posts is the app's **direct Play Store listing**:

```
https://play.google.com/store/apps/details?id=com.simplymark.diasporansync
```

## How it works

1. A user shares a profile/event/post/community event/webinar → server returns a share URL (`/share/{type}/{id}`).
2. Recipient opens the URL. The page renders Open Graph metadata for rich previews.
3. On a non-bot client, JavaScript attempts to open the app via the deep-link scheme (`diasporansync://share/{type}/{id}`).
4. If the app is not installed (deep link fails within ~1.5s), the page redirects to the Play Store listing.
5. On Android, the Play Store app opens the app's listing directly.
6. The recipient taps the app listing and installs it. After install, reopening the share link opens the app via the deep link.

For iOS, the page redirects to the App Store listing (`APP_STORE_URL`, or derived
from `APPLE_APP_APPLE_ID` as `https://apps.apple.com/app/id<id>`).

App invite links (`invite.shareUrl` from `/contacts/invite-link` and the
contact sync/matches responses) do not use the backend preview route at all:
they are direct Play Store / App Store links chosen from the caller's
platform (`X-Client-Platform`, body `platform`, or User-Agent). Legacy
`/download` links still redirect devices to the matching store.

## Configuration

Set in environment (see `src/modules/deep-links/deep-link.service.ts`):

| Env var                | Purpose                                               | Default                                                                      |
| ---------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| `PLAY_STORE_URL`       | Android listing URL                                   | `https://play.google.com/store/apps/details?id=com.simplymark.diasporansync` |
| `APP_STORE_URL`        | iOS listing URL                                       | `https://apps.apple.com/app/id<APPLE_APP_APPLE_ID>`                          |
| `APPLE_APP_APPLE_ID`   | App Store Connect ID used to derive the App Store URL | `6828555692`                                                                 |
| `APP_DEEP_LINK_SCHEME` | App scheme for deep links                             | `diasporansync`                                                              |

Legacy Play Store search URLs in `PLAY_STORE_URL` are ignored so links open the
direct listing.

## How Android users share with friends

- Tap **Share** on a profile/event/post/community event/webinar in the app → copies the share URL.
- Send via WhatsApp/SMS/any messenger.
- Friend taps link → app opens if installed, otherwise Play Store search/listing opens for install.
- After install, tapping the link again opens the shared content directly in the app.
