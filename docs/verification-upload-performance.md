# Verification uploads: what the frontend should do, and what the backend now does

## The problem

Verification (selfie + document front/back) felt slow because the app uploaded
three full-resolution images **one after another**, each routed through the API
server on its way to Cloudinary. On mobile data the transfer dominates:
compressing a 5 MB photo to a few hundred KB is worth far more than any server
tweak.

Nothing was broken. The submit step itself is a fast database write.

---

## What we did on the backend

### 1. Added a signed direct-upload endpoint

```
POST /upload/signature        Authorization: Bearer <token>
```

```json
{
  "cloudName": "your-cloud",
  "apiKey": "1234567890",
  "uploadUrl": "https://api.cloudinary.com/v1_1/your-cloud/auto/upload",
  "params": {
    "timestamp": 1766400000,
    "folder": "dagh/uploads",
    "allowed_formats": "jpg,jpeg,png,webp,heic,heif,pdf"
  },
  "signature": "...",
  "expiresAt": "2026-12-22T10:00:00.000Z",
  "maxFileSizeBytes": 10485760
}
```

Why it matters:

- The bytes go **straight to Cloudinary**, not through the API server.
- One signature works for **all three files** until `expiresAt`, so they can be
  uploaded **in parallel**.
- The signature covers `folder`, `timestamp`, and `allowed_formats`, so the
  client cannot widen them.

### 2. Corrected the documented limits

`POST /upload` actually accepts:

| Constraint | Value |
| ---------- | ----- |
| Max size | **10 MB** |
| Types | JPEG, JPG, PNG, WEBP, HEIC, HEIF, GIF, BMP, TIFF, PDF |

(The old docs said 5 MB and JPEG/PNG/PDF only.)

### 3. Deliberately did not add server-side resizing

We did not add server-side compression or upload transformations. They shrink
what is stored, but the phone still has to send the original bytes first, so
they would not make the upload faster and would add processing latency.

---

## What the frontend should do

Ordered by impact. Items 1 and 2 are the real fix.

### 1. Compress before uploading

Resize the longest edge to ~1600px and encode JPEG/WebP at quality ~80. A camera
photo typically drops from 3–6 MB to 200–500 KB, which is plenty for human
review.

```ts
// expo-image-manipulator example
const compressed = await ImageManipulator.manipulateAsync(
  uri,
  [{ resize: { width: 1600 } }],
  { compress: 0.8, format: SaveFormat.JPEG },
);
```

### 2. Upload the three files in parallel

Do not `await` each upload before starting the next.

```ts
const [selfie, front, back] = await Promise.all([
  upload(compressedSelfie),
  upload(compressedFront),
  upload(compressedBack),
]);
```

### 3. Use the direct Cloudinary upload

Request the signature once, then post each file with **every** entry of
`params` unchanged.

```ts
type SignedUpload = {
  apiKey: string;
  uploadUrl: string;
  params: Record<string, string | number>;
  signature: string;
};

// `api` is your existing authenticated fetch wrapper.
async function upload(file: { uri: string; name: string; type: string }) {
  const { data } = await api<SignedUpload>("/upload/signature", { method: "POST" });

  const form = new FormData();
  form.append("file", { uri: file.uri, name: file.name, type: file.type } as never);
  form.append("api_key", data.apiKey);
  for (const [key, value] of Object.entries(data.params)) {
    form.append(key, String(value));
  }
  form.append("signature", data.signature);

  const res = await fetch(data.uploadUrl, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Upload failed: ${res.status}`);
  const uploaded = await res.json();
  return uploaded.secure_url as string; // submit this URL
}
```

Notes:

- Do **not** set `Content-Type`; the runtime adds the multipart boundary.
- Submit the returned `secure_url`, not the Cloudinary `public_id`.
- Only call `POST /verification/cards` after all three URLs exist.
- Send any client-extracted card fields in that same submission; the backend has
  no separate OCR step and stores document numbers/MRZ as hashes only.

### 4. Retry only the file that failed

Track each file independently (`selfie`, `front`, `back`) and retry that one with
backoff. Retrying the whole set re-sends megabytes for nothing.

### 5. Show per-file progress

Three small progress indicators (or one combined bar fed by each file) feel much
faster than one blocking spinner, and they tell the user which file is stuck.

### 6. Optional: upload while the user fills the rest of the form

Start the uploads as soon as the files are picked, and only block the submit
button on the URLs. The perceived wait drops to the slowest single file.

---

## Expected impact

| Change | Effect |
| ------ | ------ |
| Compression | 5–10× fewer bytes (the dominant win) |
| Parallel uploads | roughly `max(file)` instead of `sum(files)` |
| Direct to Cloudinary | removes one network hop |
| Per-file retry | no wasted re-uploads |

Doing 1–3 together usually turns a multi-second, sometimes-failing upload into
a one-second one.

## Checklist

- [ ] Resize/compress to ~1600px and quality ~80 before upload.
- [ ] Request `/upload/signature` once.
- [ ] Upload selfie, front, and back with `Promise.all`.
- [ ] Send all `params` unchanged plus `signature` and `api_key`.
- [ ] Never set `Content-Type` manually.
- [ ] Retry each file independently with backoff.
- [ ] Show per-file progress.
- [ ] Submit the card only when all URLs are available.
