import type { ExpoPushMessage } from "expo-server-sdk";
import type { Call } from "../../generated/prisma/client.js";

/**
 * Pure helpers for building push payloads and provider messages.
 * No DB or provider dependencies so they can be unit tested in isolation.
 */

export interface CallerProfile {
  id: string;
  fullName: string;
  profile?: { bio_profile_image_url?: string | null; profileUrl?: string | null } | null;
}

export interface SenderProfile {
  id: string;
  fullName: string;
  profile?: { bio_profile_image_url?: string | null; profileUrl?: string | null } | null;
}

export type MessageNotificationType = "NEW_MESSAGE";

export interface NewMessagePayload {
  type: MessageNotificationType;
  messageId: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderAvatarUrl?: string;
  messageType: string;
  previewBody: string;
  route: string;
  schemaVersion: string;
}

export interface DevicePushTarget {
  id: string;
  platform: string;
  fcmToken: string | null;
  expoPushToken: string | null;
  apnsToken?: string | null;
  voipPushToken?: string | null;
}

export type PushProvider = "FCM" | "EXPO" | "VOIP" | "APNS";

export type PushPayload = Record<string, string>;

/**
 * Expo/FCM only accept flat string values in data payloads. Drops null and
 * undefined entries and stringifies anything else so a bad value can never
 * cause the whole notification to be rejected.
 */
export function sanitizePushData(data: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) continue;
    if (typeof value === "string") out[key] = value;
    else if (typeof value === "object") out[key] = JSON.stringify(value);
    else out[key] = String(value);
  }
  return out;
}

export function getPublicProfileImage(user: CallerProfile): string | null {
  return user.profile?.bio_profile_image_url || user.profile?.profileUrl || null;
}

const INVALID_TOKEN_MARKERS = [
  "devicenotregistered",
  "device not registered",
  "invalidregistration",
  "registrationtokennotregistered",
  "registration-token-not-registered",
  "messaging/registration-token-not-registered",
  "invalidtoken",
  "apnstokeninvalid",
  "baddevicetoken",
  "missingdevicetoken",
  "unregistered",
  "devicetokennotfortopic",
];

const TRANSIENT_MARKERS = [
  "timeout",
  "etimedout",
  "econnreset",
  "econnrefused",
  "serviceunavailable",
  "server-unavailable",
  "internal-error",
  "internalservererror",
  "message-rate-exceeded",
  "toomanyrequests",
  "shutdown",
  "expiredprovidertoken",
  "providererror",
  "429",
  "500",
  "502",
  "503",
];

export function isInvalidTokenError(error: unknown): boolean {
  const str = String(
    typeof error === "object" && error !== null && "message" in error
      ? (error as { message?: unknown }).message
      : (error ?? ""),
  ).toLowerCase();
  return INVALID_TOKEN_MARKERS.some((marker) => str.includes(marker));
}

export function isTransientProviderError(error: unknown): boolean {
  const str = String(
    typeof error === "object" && error !== null && "message" in error
      ? (error as { message?: unknown }).message
      : (error ?? ""),
  ).toLowerCase();
  return TRANSIENT_MARKERS.some((marker) => str.includes(marker));
}

/**
 * True when the token is an Expo push token (`ExponentPushToken[...]`) rather
 * than a native FCM/APNs registration token. Expo-format tokens are routinely
 * pasted into the `fcmToken` field by clients running Expo Go, where there is no
 * native FCM token. Routing those through FCM makes the provider reject the
 * message and permanently disable the device, so they must be sent via Expo
 * instead.
 */
export function isExpoPushToken(token: string): boolean {
  return token.startsWith("ExponentPushToken[") && token.endsWith("]");
}

function nativeAndroidFcmToken(device: DevicePushTarget): string | null {
  return device.platform === "ANDROID" && device.fcmToken && !isExpoPushToken(device.fcmToken)
    ? device.fcmToken
    : null;
}

/**
 * Decide which provider/token to use for a device.
 *
 * Native call events never share a path with Expo:
 *   - iOS `INCOMING_CALL` → APNs VoIP (`voipPushToken`) only
 *   - Android `INCOMING_CALL` / `CALL_STATE_CHANGED` → direct FCM (`fcmToken`) only
 *   - iOS `CALL_STATE_CHANGED` → ordinary Expo/APNs (never a new VoIP push)
 *
 * Chat messages use FCM on Android when a native FCM token exists, otherwise Expo.
 * A device is never targeted by more than one provider for the same event.
 */
export function providerForDevice(
  device: DevicePushTarget,
  payload?: PushPayload,
): { provider: PushProvider; token: string } | null {
  const eventType = payload?.type;

  if (eventType === "INCOMING_CALL") {
    if (device.platform === "IOS" && device.voipPushToken) {
      return { provider: "VOIP", token: device.voipPushToken };
    }
    const fcmToken = nativeAndroidFcmToken(device);
    if (fcmToken) return { provider: "FCM", token: fcmToken };
    return null;
  }

  if (eventType === "CALL_STATE_CHANGED") {
    const fcmToken = nativeAndroidFcmToken(device);
    if (fcmToken) return { provider: "FCM", token: fcmToken };
    if (device.platform === "IOS") {
      if (device.apnsToken) return { provider: "APNS", token: device.apnsToken };
      if (device.expoPushToken) return { provider: "EXPO", token: device.expoPushToken };
    }
    return null;
  }

  const fcmToken = nativeAndroidFcmToken(device);
  if (fcmToken) return { provider: "FCM", token: fcmToken };
  if (device.platform === "IOS") {
    // Native iOS registrations carry an APNs device token. Deliver alerts
    // directly to APNs rather than bouncing through Expo (or worse, FCM),
    // which is what silently dropped pushes when no Expo token was present.
    if (device.apnsToken) return { provider: "APNS", token: device.apnsToken };
    if (device.expoPushToken) return { provider: "EXPO", token: device.expoPushToken };
    if (device.fcmToken && isExpoPushToken(device.fcmToken)) {
      return { provider: "EXPO", token: device.fcmToken };
    }
    return null;
  }
  if (device.expoPushToken) return { provider: "EXPO", token: device.expoPushToken };
  if (device.fcmToken && isExpoPushToken(device.fcmToken)) {
    return { provider: "EXPO", token: device.fcmToken };
  }
  return null;
}

/**
 * Build the notification payload for an incoming call. The call ID returned by
 * POST /calls is carried inside `data` so the app can navigate to the exact call,
 * and `expiresAt` (the server's ringing deadline) lets the app reject expired
 * calls. `sequence` mirrors the call version so older/duplicate events can be
 * ignored. `callerImageUrl` is always a string (empty when the caller has no
 * public photo), matching the frontend contract.
 */
export function buildIncomingCallPayload(
  call: Pick<Call, "id" | "callType" | "conversationId" | "expiresAt" | "version">,
  caller: CallerProfile,
): PushPayload {
  return sanitizePushData({
    type: "INCOMING_CALL",
    callId: call.id,
    callType: call.callType,
    callerId: caller.id,
    callerName: caller.fullName,
    callerImageUrl: getPublicProfileImage(caller) ?? "",
    conversationId: call.conversationId ?? "",
    expiresAt: call.expiresAt.toISOString(),
    sequence: call.version,
  });
}

/**
 * Build the notification payload for a terminal state change (declined,
 * cancelled, missed, ended, failed). Sent to both participants so the app can
 * dismiss an obsolete incoming-call screen.
 */
export function buildCallStatePayload(
  call: Pick<Call, "id" | "callType" | "status" | "conversationId" | "version">,
): PushPayload {
  return sanitizePushData({
    type: "CALL_STATE_CHANGED",
    callId: call.id,
    callType: call.callType,
    status: call.status,
    conversationId: call.conversationId,
    sequence: call.version,
    occurredAt: new Date().toISOString(),
  });
}

const MAX_PREVIEW_LENGTH = 120;

/**
 * Build a safe preview string for the visible notification body.
 * Strips markup, collapses whitespace, and truncates to ~120 chars.
 * Never places sensitive URLs in the preview.
 */
function sanitizeTextPreview(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PREVIEW_LENGTH);
}

/**
 * Build the visible notification body based on message type.
 */
export function messagePreviewBody(
  messageType: string,
  content?: string | null,
  encrypted: boolean = false,
): string {
  if (encrypted) return "Encrypted message";
  switch (messageType) {
    case "VOICE_NOTE":
      return "Sent a voice message";
    case "IMAGE":
      return "Sent a photo";
    case "VIDEO":
      return "Sent a video";
    case "DOCUMENT":
      return "Sent a document";
    case "TEXT":
      return content ? sanitizeTextPreview(content) : "New message";
    default:
      return "New message";
  }
}

/**
 * Build the NEW_MESSAGE push payload for a chat message. The payload carries
 * enough data for the frontend to navigate to the correct conversation.
 */
export function buildNewMessagePayload(
  message: {
    id: string;
    type: string;
    content?: string | null;
    encryptionVersion?: number | null;
    ciphertext?: string | null;
  },
  sender: SenderProfile,
  conversationId: string,
): PushPayload {
  const encrypted = message.encryptionVersion != null || !!message.ciphertext;
  return sanitizePushData({
    type: "NEW_MESSAGE",
    messageId: message.id,
    conversationId,
    senderId: sender.id,
    senderName: sender.fullName,
    senderAvatarUrl: getPublicProfileImage(sender),
    senderImageUrl: getPublicProfileImage(sender),
    messageType: message.type,
    previewBody: messagePreviewBody(message.type, message.content, encrypted),
    preview: messagePreviewBody(message.type, message.content, encrypted),
    route: "/(connect)/chat/[id]",
    schemaVersion: "1",
  });
}

/**
 * Build the ANNOUNCEMENT push payload for an admin broadcast. Only a short
 * title/body and an optional in-app route are carried — no recipient-specific
 * or sensitive data — so the payload stays safe in provider logs.
 */
export function buildAnnouncementPayload(input: {
  id: string;
  title: string;
  body: string;
  category: string;
  route?: string | null;
  /** Providers collapse queued notifications sharing a key into the newest. */
  collapseKey?: string;
  /** Provider retention for undelivered notifications, in seconds. */
  ttlSeconds?: number;
}): PushPayload {
  return sanitizePushData({
    type: "ANNOUNCEMENT",
    announcementId: input.id,
    title: input.title,
    body: input.body,
    category: input.category,
    route: input.route ?? "",
    ...(input.collapseKey ? { collapseKey: input.collapseKey } : {}),
    ...(input.ttlSeconds !== undefined ? { ttlSeconds: String(input.ttlSeconds) } : {}),
    schemaVersion: "1",
  });
}

export function titleForPayload(payload: PushPayload): string {
  if (payload.type === "INCOMING_CALL") {
    return payload.callType === "VIDEO" ? "Incoming video call" : "Incoming voice call";
  }
  if (payload.type === "NEW_MESSAGE") {
    return payload.senderName || "Simply Mark";
  }
  if (payload.type === "ANNOUNCEMENT") {
    return payload.title || "Diaspora Sync";
  }
  return "Call update";
}

export function bodyForPayload(payload: PushPayload): string {
  if (payload.type === "INCOMING_CALL") {
    return `${payload.callerName ?? "Someone"} is calling...`;
  }
  if (payload.type === "NEW_MESSAGE") {
    return (
      payload.preview ||
      payload.previewBody ||
      messagePreviewBody(payload.messageType, payload.content)
    );
  }
  if (payload.type === "ANNOUNCEMENT") {
    return payload.body || payload.preview || "You have a new update";
  }
  switch (payload.status) {
    case "DECLINED":
      return "Call declined";
    case "CANCELLED":
      return "Call cancelled";
    case "MISSED":
      return "Missed call";
    case "ENDED":
      return "Call ended";
    case "FAILED":
      return "Call failed";
    default:
      return "Call ended";
  }
}

/**
 * Build an Expo push message. Uses a dedicated `messages` channel for chat
 * messages (default sound) and the `calls` channel with a custom ringtone
 * for incoming calls. `ttlSeconds` bounds how long the provider may deliver.
 */
export function buildExpoMessage(
  to: string,
  payload: PushPayload,
  ttlSeconds?: number,
): ExpoPushMessage {
  const isCall = payload.type === "INCOMING_CALL" || payload.type === "CALL_STATE_CHANGED";
  return {
    to,
    title: titleForPayload(payload),
    body: bodyForPayload(payload),
    sound: isCall ? "call_ringtone.wav" : "default",
    priority: "high",
    channelId: isCall ? "calls" : "messages",
    ...(ttlSeconds !== undefined ? { ttl: ttlSeconds } : {}),
    ...(payload.collapseKey ? { collapseId: payload.collapseKey } : {}),
    data: payload,
  };
}

/**
 * Build a Firebase Cloud Messaging message.
 *
 * - `INCOMING_CALL` — **data-only** high-priority push. Native incoming calls must
 *   NOT carry an FCM `notification` block: when backgrounded Android handles a
 *   visible notification itself and can bypass the app's custom call receiver,
 *   breaking the native call path. The receiver's FirebaseMessagingService /
 *   headless handler owns presenting the call UI. `ttlMs` (defaults to the
 *   remaining ring window) and an APNs `content-available` mirror keep delivery
 *   to the ringing period and wake the app.
 * - `CALL_STATE_CHANGED` — silent data-only cleanup so only the app handler
 *   dismisses ringing state.
 * - `NEW_MESSAGE` — visible notification with data payload.
 */
export function buildFcmMessage(
  token: string,
  payload: PushPayload,
  ttlMs?: number,
): {
  token: string;
  notification?: { title: string; body: string };
  data: PushPayload;
  android: {
    priority: "high";
    ttl?: number;
    notification?: { channelId: string; sound?: string; tag?: string };
  };
  apns: {
    headers: { "apns-priority": string; "apns-collapse-id"?: string };
    payload: { aps: { "content-available": number; alert?: { title: string; body: string } } };
  };
} {
  const isIncomingCall = payload.type === "INCOMING_CALL";
  const isCallStateChanged = payload.type === "CALL_STATE_CHANGED";
  const ttl = ttlMs !== undefined ? { ttl: ttlMs } : {};

  if (isCallStateChanged) {
    const stateTtl = ttlMs !== undefined ? { ttl: ttlMs } : { ttl: 60_000 };
    return {
      token,
      data: payload,
      android: { priority: "high", ...stateTtl },
      apns: {
        headers: { "apns-priority": "10" },
        payload: {
          aps: { "content-available": 1 },
        },
      },
    };
  }

  if (isIncomingCall) {
    return {
      token,
      data: payload,
      android: { priority: "high", ...ttl },
      apns: {
        headers: { "apns-priority": "10" },
        payload: {
          aps: { "content-available": 1 },
        },
      },
    };
  }

  const visible: { notification: { title: string; body: string }; data: PushPayload } = {
    notification: {
      title: titleForPayload(payload),
      body: bodyForPayload(payload),
    },
    data: payload,
  };

  const collapseKey = payload.collapseKey;
  return {
    token,
    ...visible,
    android: {
      priority: "high",
      ...ttl,
      notification: {
        channelId: "messages",
        sound: "default",
        ...(collapseKey ? { tag: collapseKey } : {}),
      },
    },
    apns: {
      headers: {
        "apns-priority": "10",
        ...(collapseKey ? { "apns-collapse-id": collapseKey } : {}),
      },
      payload: {
        aps: {
          "content-available": 1,
          alert: { title: titleForPayload(payload), body: bodyForPayload(payload) },
        },
      },
    },
  };
}

export interface VoipPushMessage {
  to: string;
  pushType: "voip";
  topic: string;
  body: { aps: { "content-available": number }; [key: string]: unknown };
}

export interface ApnsAlertMessage {
  to: string;
  pushType: "alert";
  topic: string;
  priority?: "10" | "5";
  collapseId?: string;
  ttlSeconds?: number;
  body: {
    aps: {
      alert: { title: string; body: string };
      sound?: string;
      "thread-id"?: string;
      "mutable-content"?: number;
      "content-available"?: number;
    };
    [key: string]: unknown;
  };
}

/**
 * Build a PushKit VoIP push. Delivered directly to the device's APNs VoIP
 * token so the OS launches the app even when it is terminated. `topic` must be
 * the app bundle ID suffixed with `.voip` (PushKit requirement). The call data
 * rides at the top level of the JSON body for `didReceiveIncomingPush`.
 */
export function buildVoipMessage(to: string, payload: PushPayload, topic: string): VoipPushMessage {
  return {
    to,
    pushType: "voip",
    topic,
    body: {
      aps: { "content-available": 1 },
      ...payload,
    },
  };
}


/**
 * Build a direct APNs alert push. `topic` must be the app's bundle ID — alert
 * pushes use the bundle ID without the `.voip` suffix required by PushKit.
 * The application payload rides at the top level so the app's notification
 * handler can route on `type` and IDs.
 */
export function buildApnsAlertMessage(
  to: string,
  payload: PushPayload,
  topic: string,
  opts: { collapseId?: string; ttlSeconds?: number } = {},
): ApnsAlertMessage {
  const collapseId = opts.collapseId ?? payload.collapseKey;
  const ttlSeconds =
    opts.ttlSeconds ?? (payload.ttlSeconds ? Number(payload.ttlSeconds) : undefined);
  return {
    to,
    pushType: "alert",
    topic,
    priority: "10",
    ...(collapseId ? { collapseId } : {}),
    ...(ttlSeconds && Number.isFinite(ttlSeconds) ? { ttlSeconds } : {}),
    body: {
      aps: {
        alert: {
          title: titleForPayload(payload),
          body: bodyForPayload(payload),
        },
        sound: payload.type === "CALL_STATE_CHANGED" ? "default" : "default",
        ...(collapseId ? { "thread-id": collapseId } : {}),
        "mutable-content": 1,
      },
      ...payload,
    },
  };
}
