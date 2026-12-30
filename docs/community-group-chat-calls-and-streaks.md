# Community: Group Chats/Calls + Engagement Streaks (Backend)

## 1) Group chats and calls — current status

**Group chats/calls are NOT supported yet.** Current implementation is 1:1:

- Messaging: `Conversation` + `Message` are 1:1 (`senderId`/`receiverId`, 2 participant conversation lookup) in `src/modules/messages/messages.controller.ts`.
- Calls: `Call` is 1:1 (`callerId`/`receiverId`/single room) in `src/modules/messages/calls.controller.ts`.
- Community access: `CommunityConnection` is 1:1 and ACCEPTED unlocks chat/calls (`src/modules/community-connections/community-connection.service.ts`).

## 2) Group chats/calls — implementation plan

### Phase A: Group chat (recommended first)
1. **Schema**
   - `Conversation.type`: `DIRECT | GROUP`.
   - `ConversationParticipant` (conversationId, userId, role OWNER/ADMIN/MEMBER, joinedAt, leftAt, lastReadAt, muted).
   - Group fields: name, avatarUrl, createdBy, maxMembers.
   - Keep direct-message compatibility; backfill existing 1:1 conversations into participants.
2. **Messages**
   - Send by `conversationId` for groups; fan out push/outbox to all active participants except sender.
   - Per-participant unread/read state (`lastReadAt`/receipts), not only message.isRead.
   - Socket events scoped to conversation/participant rooms.
3. **APIs**
   - Create group, add/remove members, leave, rename/avatar, list members/messages.
4. **Rules**
   - Only accepted community connections can be added (or product-defined rule), block checks per member, size limit.
5. **E2EE**
   - Current encryption is 1:1-shaped. Group E2EE needs sender-keys/MLS; decide before launch.

### Phase B: Group calls
1. Pick SFU/media stack first (LiveKit/Agora/mediasoup etc.) for 3+ participants.
2. Add `CallParticipant` (invited/ringing/joined/left/declined/missed).
3. Initiate/join/leave/end by room with per-participant tokens and fanout ringing/push.
4. Start with group voice, cap participants, then add video.

## 3) Community engagement streaks — implemented (backend)

### What was added
- Prisma model: `CommunityEngagementStreak` (`prisma/schema.prisma`) + migration SQL:
  - `prisma/migrations/20261230000000_community_engagement_streaks/migration.sql`
- Streak service: `src/modules/community-connections/community-engagement-streak.service.ts`
- Message hook (best-effort): `deliverMessage()` records engagement for sender->receiver after message create (`src/modules/messages/messages.controller.ts`).
- Call hook (best-effort): answered call end records engagement for both participants (`src/modules/messages/calls.controller.ts`).
- Connection responses now include `streak`.
- New endpoint: `GET /community/connections/:id/streak`.

### Streak rules (v1)
- Applies only to **ACCEPTED** community connections.
- A qualifying action = message send (1:1) or answered call.
- Day boundary = **UTC day**.
- A day counts toward streak when **both** users performed a qualifying action on the same UTC day.
- If mutual day is consecutive to previous mutual day: `currentStreakDays + 1`.
- If a day is missed (last mutual day older than yesterday): streak resets on next mutual day.
- Idempotent per day/side (repeated actions don't inflate).
- `isAtRisk` is true when streak is alive (last mutual was yesterday), today is not yet mutual, and only one side has acted today.

### API shape

`GET /community/connections` items / connection responses now include:

```json
{
  "id": "connection-id",
  "status": "ACCEPTED",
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

`GET /community/connections/:id/streak` returns the same `streak` object.

### Notes
- Hooks are best-effort (`catch`/non-blocking) so messaging/calls are not broken by streak write issues.
- Migration must be applied before streak reads/writes hit DB (`prisma migrate deploy` in the right environment).
- Future improvements: local timezone streaks, grace window, "streak at risk" push reminder, streak restore, backfill from historical messages/calls.

## 4) Group chat — backend MVP implemented

### Endpoints (mounted under `/messages`, auth required)
- `POST /messages/groups`
  - body: `{ "name": "Family", "memberIds": ["userId1","userId2"] }`
  - creates GROUP conversation + participant rows (creator becomes OWNER). Members must be communicable (matched/accepted connection) and not blocked.
- `GET /messages/groups/:conversationId`
  - returns group conversation + active members.
- `POST /messages/groups/:conversationId/members`
  - body: `{ "memberIds": ["userId"] }` (OWNER/ADMIN only)
- `DELETE /messages/groups/:conversationId/members/:userId`
  - remove member (OWNER/ADMIN) or self-leave.
- `POST /messages/groups/:conversationId/messages`
  - body: `{ "content": "hi", "type": "TEXT", "clientId": "optional-idempotency" }`
  - stores group message (`receiverId=null`), updates conversation, enqueues outbox push per recipient, emits socket `new_message` to each member.

### Existing endpoints behavior
- `GET /messages/conversations` now includes group conversations (`isGroup`, `name`, `memberCount`).
- `GET /messages/conversations/:conversationId` returns group messages as well (membership checked).

### Notes / limits (MVP)
- Max 50 members.
- Group messages are not E2EE in this MVP (1:1 encryption fields remain; group E2EE needs sender-keys/MLS).
- Read receipts for groups are not fully per-user yet (existing direct-message read model is used).
- Migration: `prisma/migrations/20261230010000_group_chat_and_group_calls/migration.sql`

## 5) Group calls — backend MVP implemented (signaling/data)

### Endpoints (mounted under `/calls`, auth required)
- `POST /calls/group`
  - body: `{ "conversationId": "<groupConversationId>", "callType": "VOICE" | "VIDEO" }`
  - creates a group call (`isGroup=true`, `receiverId=null`) + `CallParticipant` rows for all active group members; marks caller JOINED, others RINGING; emits `call.incoming` to members.
- `POST /calls/:callId/join`
  - participant joins (status -> JOINED, call becomes ANSWERED on first join); emits `call.participant_joined`.
- `POST /calls/:callId/leave`
  - participant leaves; when no active participants remain, call ends and engagement streaks are recorded for joined pairs.
- `GET /calls/:callId/participants`
  - returns call + participants.

### Important limitation
- This is a **backend signaling/data MVP**, not a full media system. Multi-party audio/video media still requires an SFU/media provider (e.g. LiveKit/Agora/mediasoup) and client-side room/media handling. The endpoints/models provide the backend contract for that integration.
