# Frontend — Admin Broadcast Notifications

This document explains how the mobile app (Expo / React Native) should handle
admin‑authored push notifications (type `"ANNOUNCEMENT"`). The backend already
sends these via the existing Expo/FCM/APNs pipeline; the app only needs to
render them and optionally deep‑link.

## 1. Push payload format

The backend sends a push with `data` payload (Expo/FCM data-only):

```json
{
  "type": "ANNOUNCEMENT",
  "announcementId": "8a1c...",
  "title": "New itinerary planner",
  "body": "Plan multi-city trips in minutes.",
  "category": "PROMOTION",
  "route": "/itinerary",
  "schemaVersion": "1"
}
```

| Key | Type | Description |
|---|---|---|
| `type` | `"ANNOUNCEMENT"` | Identifies the payload as an admin broadcast |
| `announcementId` | `string` | UUID — use to fetch details or mark as read |
| `title` | `string` | Notification title (shown in the push banner) |
| `body` | `string` | Notification body (shown in the push banner) |
| `category` | `"ANNOUNCEMENT"` \| `"PROMOTION"` | `ANNOUNCEMENT` = opt‑out, `PROMOTION` = opt‑in only |
| `route` | `string` (starts with `/`) | Optional deep‑link path into the app |
| `schemaVersion` | `"1"` | Payload version — increment if the shape changes |

**Important:** The payload is *data‑only* (no `notification` block). The app's
push handler must create the notification UI from these fields.

## 2. Handling the push in Expo (React Native)

If using **Expo Go** or a bare React Native app with `expo-notifications`:

### a) Register the notification handler (app entry point)

```ts
// App.tsx (or wherever you initialize notifications)
import * as Notifications from 'expo-notifications';
import * as Permissions from 'expo-permissions';
import { expoPushTokenReceivedHandler } from '@expo-notifications/react-native';

// When the app is in foreground, background, or terminated:
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: false,
    shouldSetBadgeTo: 0,
  }),
});
```

### b) Register the device token with the backend

```ts
// After obtaining the Expo push token:
const token = await Notifications.getExpoPushTokenAsync({
  projectId: 'your-expo-project-id',
});

// Send it to the backend
await fetch('/devices/register', {
  method: 'POST',
  headers: { Authorization: `Bearer ${userJwt}` },
  body: JSON.stringify({
    deviceId: deviceId, // your unique device identifier
    platform: 'IOS' || 'ANDROID',
    expoPushToken: token,
  }),
});
```

### c) Listen for incoming announcements

```ts
// App.js or main app screen
import * as Notifications from 'expo-notifications';

Notifications.addNotificationReceivedListener(notification => {
  const { request } = notification;
  const data = request.content.data;

  if (data?.type === 'ANNOUNCEMENT') {
    const { announcementId, title, body, category, route } = data;

    // Show a custom notification (or use the default)
    console.log('Announcement received:', { announcementId, title, body, route });

    // Optionally navigate/deep-link
    if (route) {
      // Assuming you use React Navigation:
      // navigation.navigate(route, { announcementId });
    }

    // You could also store it in state and show a local notification:
    // Notifications.presentAsync({ ... });
  }
});
```

### d) Handle taps on the notification (foreground/background/terminated)

```ts
Notifications.addNotificationResponseReceivedListener(async notification => {
  const { response } = notification;
  const data = response.notification.request.content.data;

  if (data?.type === 'ANNOUNCEMENT') {
    const { announcementId, route } = data;

    // Navigate to the announced route
    if (route) {
      // navigation.navigate(route, { announcementId });
    }

    // Or show an in-app alert
    // Alert.alert('Announcement', data.body);
  }
});
```

### e) Android-specific: create notification channels

The backend uses the existing `messages` channel for visible notifications.
Add this at app startup:

```ts
import * as Notifications from 'expo-notifications';
import * as Permissions from 'expo-permissions';

async function createChannels() {
  await Notifications.createNotificationChannelAsync('announcements', {
    name: 'Announcements',
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: true,
  });
}

// Also ensure the existing 'messages' channel exists if used for chat
```

## 3. Handling the push in native iOS (without Expo)

If the app uses native iOS push via APNs/VoIP:

### a) Register for push notifications in `AppDelegate`

```objc
// AppDelegate.m
- (BOOL)application:(UIApplication *)application
 didRegisterForRemoteNotificationsWithDeviceToken:(NSData *)deviceToken {
  // Forward the token to the JS bridge (if using React Native)
  // or send to your backend directly.
  return YES;
}

- (void)application:(UIApplication *)application
didReceiveRemoteNotification:(NSDictionary *)userInfo
fetchCompletionHandler:(void (^)(UIBackgroundFetchResult))fetchCompletionHandler {
  // Forward to React Native bridge
  // The payload will contain: type: "ANNOUNCEMENT", announcementId, title, body, category, route
}
```

### b) JavaScript side (same as Expo above)

Use `Notifications.addNotificationReceivedListener` and
`Notifications.addNotificationResponseReceivedListener` — they work the same
whether the push comes via Expo or native APNs.

## 4. In-app handling

When the app is open and the user taps a notification (or opens the app),
the `announcementId` can be used to:

- Fetch the announcement details from the backend (`GET /admin/notifications/broadcasts/:id`)
- Show a banner/toast inside the app
- Navigate to a specific screen (the `route` field from the payload)

### Example: React Navigation deep-link

```ts
// In your screen component
useEffect(() => {
  const url = useNavigation('navigation').canGoBack()
    ? undefined
    : navigation.getParam('announcementId');

  if (url) {
    // Fetch announcement or show a toast
    // fetch(`/admin/notifications/broadcasts/${url}`)
    //   .then(r => r.json())
    //   .then(data => showAnnouncementToast(data));
  }
}, [navigation]);
```

## 5. User opt‑in / preferences

Users can toggle announcement delivery via the device settings endpoint:

```http
GET    /devices/notifications/preferences
PATCH  /devices/notifications/preferences
```

| Field | Default | Effect |
|---|---|---|
| `announcementsEnabled` | `true` | When `false`, `ANNOUNCEMENT` pushes are skipped |
| `promotionsEnabled` | `false` | When `false`, `PROMOTION` pushes are skipped |

The app can call these endpoints on launch to respect the user's current preference.

## 6. Backend API reference (for context)

| Endpoint | Method | Permission | Description |
|---|---|---|---|
| `POST /admin/notifications/broadcasts` | `create` | `notifications.manage` | Create a broadcast (immediate or scheduled) |
| `GET /admin/notifications/broadcasts/audience-preview` | `preview` | `notifications.view` | Count eligible recipients by category/audience |
| `GET /admin/notifications/broadcasts/:id` | `get` | `notifications.view` | Broadcast detail + delivery status |
| `GET /devices/notifications/preferences` | `get` | `notifications.view` | User's opt‑in status |

## 7. Testing locally

1. Register a test device token via `/devices/register`
2. Create a broadcast via `POST /admin/notifications/broadcasts` with `sendNow: true`
3. Verify the push arrives on the device — check the console for the `ANNOUNCEMENT` payload
4. Use `GET /admin/notifications/broadcasts/:id` to see delivery status (`SENT`, `DELIVERED`, `FAILED`)

## 8. Known quirks

- **Android 8+**: Must create notification channels; otherwise the OS silently drops notifications.
- **Expo Go**: Push works only on a physical device or Expo preview build — not on the web/mobile simulator without extra config.
- **FCM fallback**: If Firebase is uninitialized, the backend falls back to Expo. Ensure `FIREBASE_*` env vars are set if you want native FCM.
- **Route field**: Always starts with `/`. The app should treat it as a deep‑link path, not a display string.

---

**Need more?** The backend payload builder is in
`src/helpers/pushPayload.ts:buildAnnouncementPayload`. The admin API is in
`docs/admin-broadcasts.md`. The data model is `Announcement` + `AnnouncementDelivery`
in `prisma/schema.prisma`.