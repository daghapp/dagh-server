# Community connections, chat, and calls

This describes the backend contract for the community (non-dating) chat and
call experience, including how it behaves on poor connections.

## Access model

Before this change, `/messages` and `/calls` required a **mutual dating match**.
The communication gate is now:

> a mutual dating match **or** an accepted community connection

`canUsersCommunicate()` in `src/helpers/safety.ts` is the single check used by
text messages, voice notes, and call initiation. Blocking is still checked
separately and always wins.

Connections are **not** dating matches. A connection has a label
(`FRIEND`, `FAMILY`, `BUSINESS`, `OTHER`) and carries no romantic meaning.

## Connection endpoints (`/community/connections`)

All require bearer auth.

| Method | Path | Purpose |
| ------ | ---- | ------- |
| GET | `/discover` | Phonebook contacts on the app, with connection state. No dating fields. |
| GET | `/?status=ACCEPTED` | The member's connections (incoming/outgoing). |
| POST | `/request` | `{ targetId, relationship? }` — request or accept mutual intent. |
| POST | `/:id/respond` | `{ action: "ACCEPT" \| "DECLINE", relationship? }`. |
| DELETE | `/:id` | Remove a connection (either side). |

### Spec-compatible aliases

These are equivalent, frontend-friendly aliases (also mounted):

| Method | Path | Purpose |
| ------ | ---- | ------- |
| POST | `/api/connections/requests` | `{ targetUserId, relationship?, note? }` — idempotent create; returns 409 with existing state when already pending/connected. |
| POST | `/api/connections/requests/:requestId/respond` | `{ action: "ACCEPT" \| "DECLINE" }`. |
| DELETE | `/api/connections/:userId` | Withdraw/remove by the other user's id. |

Connection requests are serialized per user-pair (transaction + advisory lock) to prevent duplicate opposite-direction pending rows under concurrent taps.

### Discovery response

`/discover` reuses the existing contact-book matching but strips dating data:

```json
{
  "userId": "...",
  "name": "Ama Mensah",
  "phoneNumber": "+233...",
  "avatarUrl": null,
  "connectionId": null,
  "status": null,
  "relationship": null,
  "direction": null,
  "canChat": false
}
```

There is no `headline`, `hasDatingProfile`, or dating photo. Use `canChat` to
decide between **Start Chat**, **Connect**, **Requested**, and **Accept**.

### Request outcomes

`POST /request` returns an `outcome`:

- `REQUESTED` — new pending request
- `ACCEPTED` — the other member had already requested you, so it was merged
- `ALREADY_REQUESTED` / `ALREADY_CONNECTED` — idempotent repeat

## Messages and offline queue

`POST /messages` and `POST /messages/voice-note` accept an optional
`clientId` (client-generated, max 64 chars). It is unique per sender.

- Retrying the same `clientId` returns the original message with
  `notification.status: "DUPLICATE"` instead of creating a second row.
- A concurrent retry that loses the unique race also returns the winner.
- Clients should therefore: store the message locally with a generated
  `clientId`, show a **Queued** state, retry with backoff, and mark it sent only
  when the server responds.

Media is uploaded before the message is queued (voice notes via
`/messages/voice-note`, images via the existing upload endpoint), so the queued
record can reference a URL.

### Flushing the queue

`POST /messages/batch` takes `{ messages: [...] }` (max 50), each entry shaped
like a normal send with its own `clientId`. It returns per-item results
(`CREATED`, `DUPLICATE`, `SKIPPED`, `FAILED`) plus `counts`, so the app deletes
only the entries that succeeded. One request on reconnect beats 50 round trips
on a weak network.

### Catching up after being offline

`GET /messages/sync?since=<ISO>&limit=200` returns sent and received messages
after the cursor, oldest first, as `{ messages, nextSince, hasMore }`. Call it
repeatedly with `nextSince` while `hasMore` is true.

### Delivery state

`PATCH /messages/:messageId/delivered` lets the receiving device acknowledge
receipt (`deliveredAt`); `PATCH /messages/:messageId/read` remains the read
receipt (`isRead`/`readAt`).

## Calls and weak networks

The existing call flow (`/calls`, socket signaling, LiveKit tokens,
`docs/call-integration-guide.md`) is unchanged. Community connections simply
gain access to it.

The following are **client-side responsibilities** and are not enforced by the
server:

- Audio-first fallback: start with `callType: "VOICE"` on weak networks and
  only upgrade to video when bandwidth recovers.
- Opus / low-bitrate audio, jitter buffer, and packet-loss handling (WebRTC or
  LiveKit).
- A network health indicator and "Weak signal — switched to Audio Only".
- Holding a dropped participant's seat and reconnecting (the server tolerates
  reconnects to the same call; `expiresAt` bounds ringing).

## Not implemented yet

These parts of the workflow need a separate backend phase (and a client app):

- Meeting rooms, recording storage, transcripts, and the staff archive.
- Server-side media transcoding/compression for chat attachments.
- A dedicated staff authentication/directory surface.

The current `Call` model and LiveKit token helpers are the foundation those
would build on.
