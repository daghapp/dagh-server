# Frontend Guide: Backend Changes (2026-12-30)

This document covers backend changes made in this session that affect frontend integration.

## Summary

1. **Content posts:** users can now delete their own posts.
2. **Daily Brief:** backend personalization/UX support added (personal framing, reasons, top pick, preferences, streak/state, saved items, interaction feedback).
3. **Community connections:** engagement streaks (pair streaks) added.
4. **Messaging:** group chat MVP added.
5. **Calls:** group call MVP (signaling/data contract) added.

Related docs:
- `docs/frontend-daily-brief-personalized-experience.md` (detailed daily brief guide)
- `docs/community-group-chat-calls-and-streaks.md` (streak/group chat/call details)

---

## 1) Content post delete (community posts)

### What changed
Previously there was no endpoint for deleting a post (only comments could be deleted). Now post owners (and admins) can delete a post.

### Endpoint
- `DELETE /content/posts/:id` (auth required)

### Behavior
- Allowed for the post author or an admin.
- `401` unauthorized.
- `403` if caller is not owner/admin.
- `404` if post not found.
- On success deletes the post and its comments/replies. Related appeals are removed by DB cascade.

### Success response
```json
{
  "success": true,
  "data": { "id": "<postId>" }
}
```

### Frontend notes
- Show delete only for the post owner (or admin UI).
- After delete, remove post from feed/detail and handle 404 gracefully.

### Existing media fields (confirmed)
Post create already supports media fields:
- `POST /content/posts` accepts `images`, `videos`, and legacy `mediaUrls` (string URL arrays).
- Upload endpoints remain the same (`/uploads/...` flow used by app).

---

## 2) Daily Brief personalization (backend)

The daily brief is now more "mine" on the backend: personalized selection/ranking, stronger reasons, personal summary/greeting, top pick, continuity, preferences, streak, saved items, and feedback effects.

The base brief is still generated once per day; personalization is per-user (grounded in real brief items/signals).

### 2.1 Read endpoints (send auth token when available)

- `GET /briefs/latest`
- `GET /briefs/:date` (`YYYY-MM-DD`)
- `GET /briefs?limit=20&offset=0`

Behavior:
- No token: shared brief (public/unchanged).
- With valid bearer token: per-user personalized snapshot (lazy materialized).

Personalized response adds:
```json
{
  "success": true,
  "data": {
    "summary": "Good morning, Ama — your brief for Accra\nToday’s focus: ...\n- Top pick: ... (Because you follow Travel)",
    "items": [
      {
        "id": "post-123",
        "title": "...",
        "body": "...",
        "route": "/content/posts/post-123",
        "topic": "TRAVEL",
        "reason": "Because you follow Travel",
        "isTopPick": true
      }
    ],
    "topPickId": "post-123",
    "personalized": true,
    "seen": false,
    "seenAt": null,
    "isCaughtUp": false,
    "generatedAt": "2026-12-30T06:00:05.000Z"
  }
}
```

Frontend rendering:
- Use `topPickId` / `isTopPick` for hero card.
- Show `reason` on each card ("Why this is for you").
- Use `summary` as personal intro.
- If `isCaughtUp` true, show "You're all caught up".

### 2.2 Pending/catch-up

- `GET /briefs/pending` (auth required)

Returns unseen briefs (newest first):
```json
{
  "success": true,
  "data": {
    "briefs": [/* personalized brief objects */],
    "unseenCount": 2,
    "lastSeenAt": "2026-12-29T07:10:00.000Z"
  }
}
```

Use for "Since your last brief" / offline catch-up.

### 2.3 Mark seen

- `POST /briefs/:id/seen` (auth required)

```json
{ "success": true, "data": { "briefId": "...", "seenAt": "..." }, "message": "Brief marked as seen" }
```

Call when user finishes the brief.

### 2.4 Preferences (explicit personalization/control)

- `GET /briefs/preferences` (auth required)
- `PUT /briefs/preferences` (auth required)

(Existing device equivalents also exist: `GET/PATCH /devices/brief/preferences`.)

Payload/response:
```json
{
  "topics": ["TRAVEL", "PROPERTY"],
  "mutedTopics": ["DATING"],
  "maxPushItems": 3,
  "deliveryTime": "07:30",
  "hasDeliveryTime": true
}
```

Rules:
- `topics` allowed: `TRAVEL`, `DATING`, `COMMUNITY`, `PROPERTY`, `EVENTS`
- `mutedTopics` excludes topics completely
- `maxPushItems`: 1-5
- `deliveryTime`: `"HH:mm"` (24h) or `null`/`""` to clear
- send only changed fields (PUT accepts partial)

Use for setup ("What do you want in your brief?") and settings.

### 2.5 State (streak/setup/saved)

- `GET /briefs/state` (auth required)

```json
{
  "success": true,
  "data": {
    "preferences": { "topics": [], "mutedTopics": [], "maxPushItems": 3, "deliveryTime": null, "hasDeliveryTime": false },
    "streakDays": 3,
    "lastSeenDate": "2026-12-30",
    "lastSeenAt": "2026-12-30T07:12:00.000Z",
    "savedCount": 5,
    "needsPersonalizationSetup": false
  }
}
```

Frontend:
- show streak subtly.
- show setup CTA when `needsPersonalizationSetup` is true.

### 2.6 Interaction feedback (learning loop)

- `POST /briefs/:id/interactions` (auth required)

Body:
```json
{ "itemId": "post-123", "action": "SAVE" }
```
Actions: `VIEW`, `OPEN`, `SAVE`, `DISMISS`

Response includes `effect`:
```json
{
  "success": true,
  "data": {
    "id": "...", "briefId": "...", "itemId": "post-123", "action": "SAVE", "topic": "TRAVEL",
    "effect": "Saved. We'll show you more like this."
  }
}
```

Effects:
- SAVE: "Saved. We'll show you more like this."
- DISMISS: "Got it. We'll show less like this."
- OPEN: "Thanks. We'll use this to personalize your brief."
- VIEW: "Interaction recorded."

Frontend:
- OPEN on tap, SAVE on bookmark, DISMISS on "less like this", VIEW optional.
- show toast from `effect`.
- after DISMISS, optionally offer "Mute topic" (preferences update).

### 2.7 Saved items

- `GET /briefs/saved?limit=20` (auth required)

Returns saved brief items with brief metadata and resolved item payload.

### 2.8 Push behavior
- Personalized push title/body (name/greeting + top picks + reasons).
- Route still points to brief (`/briefs/latest`).
- Uses collapse key `daily-brief` and 7-day TTL.
- Delivery may be deferred to user's preferred `deliveryTime`.

Frontend should not parse push body text; use payload route.

---

## 3) Community engagement streaks (pair streaks)

Streaks track mutual engagement between two **ACCEPTED** community connections.

### How streaks work (v1)
- Qualifying action: 1:1 message send or answered call.
- UTC day boundary.
- Day counts when **both** users do a qualifying action on same UTC day.
- Consecutive mutual days increment streak; missed day resets.
- Idempotent per day/side.

### API

Connection objects (`GET /community/connections`, request/respond responses) now include `streak` (null when not accepted/no streak yet):

```json
{
  "id": "connection-id",
  "status": "ACCEPTED",
  "...": "...",
  "streak": {
    "connectionId": "connection-id",
    "currentStreakDays": 4,
    "longestStreakDays": 7,
    "lastMutualDate": "2026-12-30",
    "isAtRisk": false,
    "myActionToday": true,
    "otherActionToday": true
  }
}
```

New endpoint:
- `GET /community/connections/:id/streak` (auth required) -> returns the streak object.

### Frontend rendering
- Show `currentStreakDays` on accepted connection/chat header.
- `isAtRisk`: show gentle nudge ("Keep your streak going").
- `myActionToday` / `otherActionToday` can explain who still needs to engage.

---

## 4) Group chat (MVP)

Group chat is now available as a backend MVP under messages.

### Endpoints (auth required)
- `POST /messages/groups`
  - body: `{ "name": "Family", "memberIds": ["userId1", "userId2"] }`
  - creates group (creator is OWNER). Members must be communicable (matched/accepted connection) and not blocked. Max 50 members.
- `GET /messages/groups/:conversationId`
  - group details + active members.
- `POST /messages/groups/:conversationId/members`
  - body: `{ "memberIds": ["userId3"] }` (OWNER/ADMIN only)
- `DELETE /messages/groups/:conversationId/members/:userId`
  - remove member (OWNER/ADMIN) or self leave.
- `POST /messages/groups/:conversationId/messages`
  - body: `{ "content": "Hi team", "type": "TEXT", "clientId": "optional-uuid" }`
  - creates group message, fans out push/outbox/socket to members.

### Conversation/message behavior
- `GET /messages/conversations` includes group conversations with `isGroup`, `name`, `memberCount`.
- `GET /messages/conversations/:conversationId` returns group messages (membership checked).
- Group messages have `receiverId: null` and a `sender`.

### Frontend notes
- For group conversations, render group name/avatar/member count instead of "other user".
- Send group messages to `/messages/groups/:conversationId/messages` (not `/messages` with receiverId).
- For direct chats, keep existing `/messages` flow.

### MVP limits
- Max 50 members.
- Group E2EE not implemented (1:1 encryption model only).
- Per-user group read receipts are not fully implemented yet.

---

## 5) Group calls (MVP, signaling/data)

Group call backend contract is available; real multi-party media requires SFU/client integration.

### Endpoints (auth required)
- `POST /calls/group`
  - body: `{ "conversationId": "<groupConversationId>", "callType": "VOICE" }` (`VIDEO` also accepted)
  - creates group call (`isGroup=true`) and participant rows; caller marked JOINED, others RINGING; emits `call.incoming` to members.
- `POST /calls/:callId/join`
  - marks participant JOINED; call becomes ANSWERED on first join; emits `call.participant_joined`.
- `POST /calls/:callId/leave`
  - marks participant LEFT; if no active participants remain, call ends and streak engagement recorded for joined pairs.
- `GET /calls/:callId/participants`
  - returns call with participants.

### Socket events (emitted by backend)
- `call.incoming` (to invited members)
- `call.ringing` (to caller)
- `call.participant_joined` / `call.participant_left`
- existing call events may still be emitted by 1:1 flows

### Frontend notes
- Use group call endpoints only for group conversations.
- Show participant states from `GET /calls/:callId/participants`.
- Media transport (actual audio/video) must be wired via your chosen SFU/RTC layer; backend provides call/participant state and signaling events.

### MVP limits
- No SFU/media server integration in backend.
- No group-call push fanout parity with 1:1 incoming-call push yet.
- 1:1 call flow remains unchanged.

---

## 6) Migration / rollout notes

Apply migrations before using new features:
- `prisma/migrations/20261230000000_community_engagement_streaks/migration.sql`
- `prisma/migrations/20261230010000_group_chat_and_group_calls/migration.sql`

Backend safety:
- Streak hooks are best-effort (non-blocking) so they should not break message/call flows if streak write fails.
- TypeScript compile passed (`npx tsc --noEmit`).
- Module smoke imports passed for changed daily-brief/group-chat/streak modules.

## 7) Quick frontend checklist

- [ ] Post detail/feed: allow owner to delete (`DELETE /content/posts/:id`).
- [ ] Daily brief: render `topPickId`, `reason`, `isCaughtUp`, pending catch-up, seen, preferences, state, saved, interaction effects.
- [ ] Connections/chat header: render `streak` and `isAtRisk`.
- [ ] Conversations: support `isGroup` conversations.
- [ ] Group chat: create/manage/send via `/messages/groups...`.
- [ ] Group calls: use `/calls/group` + join/leave/participants and handle participant socket events.
