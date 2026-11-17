# Developer API (`/api/v1`)

A small, key-authenticated HTTP API for driving your own 64×64 LED matrix from scripts, home automation or anything else that can send HTTP requests.

- **Base URL:** `https://<your-host>/api/v1` (local dev stack: `http://localhost:8080/api/v1`)
- **Auth:** `Authorization: Bearer lmx_...` (API key, see below). The session cookie of the web app is **not** accepted here.
- **CORS:** open (`Access-Control-Allow-Origin: *`, no credentials), so browser scripts on any origin can call it.
- **OpenAPI:** [`openapi.yaml`](openapi.yaml), served without a key at `GET /api/v1/openapi.yaml` (load it into Swagger Editor, Postman or a client generator).
- **Implementation:** `src/rest/restDevApi.ts`, key handling in `src/rest/restApiKeys.ts` and `src/services/db/apiKeyService.ts`.

## Quick start

```bash
export LMX_KEY="lmx_..."               # created in the app under Settings → API keys
export LMX_URL="http://localhost:8080/api/v1"

# Is the matrix online?
curl -H "Authorization: Bearer $LMX_KEY" "$LMX_URL/display"

# Show some text
curl -X POST "$LMX_URL/display/text" \
  -H "Authorization: Bearer $LMX_KEY" -H "Content-Type: application/json" \
  -d '{"text": "Hello!", "color": "#ff8800"}'

# Show an image
curl -X POST "$LMX_URL/display/image?fit=cover" \
  -H "Authorization: Bearer $LMX_KEY" -H "Content-Type: image/png" \
  --data-binary @cat.png
```

## API keys

Keys are created and revoked by the logged-in user, either in the app (Settings → API keys) or via the normal, cookie/JWT-authenticated REST API:

| Method | Path | Body | Response |
|---|---|---|---|
| `GET` | `/api/api-keys` | – | `200`, list of keys (without token) |
| `POST` | `/api/api-keys` | `{ "name": "my script" }` (1–64 chars) | `201`, `{ key, token }` |
| `DELETE` | `/api/api-keys/:id` | – | `200`, `{ removed: true }` or `404` |

- The plain token (`lmx_` + 43 base64url chars) is returned **only once** on creation. The server stores just its SHA-256 hash; a lost key cannot be recovered, only replaced.
- `prefix` (e.g. `lmx_AbC123`) is stored so keys can be told apart in the UI.
- At most **10 keys per user** (`400`, `code: "API_KEY_LIMIT_REACHED"`).
- Every new key gets the scope `display:write`. Currently the only scope.
- `lastUsedAt` is updated at most once per minute per key.
- Keys stop working immediately when deleted or when the owning user is deleted.

Key object as returned by the API:

```json
{
  "id": "665f1c...",
  "name": "my script",
  "prefix": "lmx_AbC123",
  "scopes": ["display:write"],
  "lastUsedAt": "2026-11-01T10:00:00.000Z",
  "createdAt": "2026-10-30T18:12:44.000Z"
}
```

## Response format

All responses use the backend's common envelope:

```jsonc
// success
{ "ok": true, "data": { ... } }

// error
{ "ok": false, "data": { "message": "...", "code": "VALIDATION_FAILED", "details": ["text is required"] } }
```

`code` and `details` are only present for some errors.

## Endpoints

All write endpoints return **`202 Accepted`** with

```json
{ "ok": true, "data": { "delivered": true } }
```

`delivered` tells whether at least one of the user's matrix devices is online right now. If it is `false`, the request was still accepted: text settings are persisted and shown once a device connects; pixel and image frames are transient and are **not** stored.

Writing to the display switches the matrix into the matching mode (`pixel` for pixels/images, `text` for text), just like doing it in the app.

### `GET /display`

Current state of the matrix. No scope required.

```json
{
  "ok": true,
  "data": { "mode": "text", "online": true, "width": 64, "height": 64 }
}
```

`mode` is one of `image`, `text`, `idle`, `music`, `clock`, `game_of_life`, `tamagotchi`, `pixel`.

### `POST /display/text`

Scope: `display:write`. Body: JSON.

| Field | Type | Required | Notes |
|---|---|---|---|
| `text` | string | yes | non-empty, max 1000 chars |
| `color` | string | no | `#rrggbb` (the `#` is optional) |
| `align` | string | no | `left`, `center`, `right` |
| `size` | integer | no | 1–5 |
| `speed` | number | no | 0–10 |

Omitted optional fields keep the values the user last used in the app.

```bash
curl -X POST "$LMX_URL/display/text" \
  -H "Authorization: Bearer $LMX_KEY" -H "Content-Type: application/json" \
  -d '{"text": "Build passed", "color": "#00ff00", "align": "center", "size": 2, "speed": 4}'
```

### `POST /display/image`

Scope: `display:write`. Send the image as **raw request body** (not multipart).

- `Content-Type`: `image/png`, `image/jpeg`, `image/webp` or `image/gif`
- Max size: 2 MB, max 4096×4096 input pixels
- Query `fit` (optional): `contain` (default, letterboxed in black), `cover` (cropped), `fill` (stretched)

The server converts the image to 64×64 RGB: EXIF orientation is applied, transparency becomes black, small images (≤ 64×64) are scaled with nearest-neighbour so pixel art stays crisp. Animated GIFs show their first frame.

```bash
curl -X POST "$LMX_URL/display/image?fit=contain" \
  -H "Authorization: Bearer $LMX_KEY" -H "Content-Type: image/jpeg" \
  --data-binary @photo.jpg
```

Errors: `400` for an empty body, a wrong `Content-Type` or an unreadable image.

### `POST /display/pixels`

Scope: `display:write`. Sends one full frame of 64×64 pixels, row by row from the top-left corner. Two formats:

**Binary** (`Content-Type: application/octet-stream`): exactly 12288 bytes (`64 * 64 * 3`), `R G B` per pixel.

```bash
# Solid red frame
python3 -c "import sys; sys.stdout.buffer.write(bytes([255, 0, 0]) * 4096)" |
  curl -X POST "$LMX_URL/display/pixels" \
    -H "Authorization: Bearer $LMX_KEY" -H "Content-Type: application/octet-stream" \
    --data-binary @-
```

**JSON** (`Content-Type: application/json`): `{ "pixels": [...] }` with exactly 4096 `"#rrggbb"` strings.

```js
const pixels = Array.from({ length: 64 * 64 }, (_, i) => {
    const x = i % 64;
    const y = Math.floor(i / 64);
    return (x + y) % 2 ? "#ffffff" : "#000000"; // checkerboard
});

await fetch(`${LMX_URL}/display/pixels`, {
    method: "POST",
    headers: { Authorization: `Bearer ${LMX_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ pixels }),
});
```

Errors: `400` with a message naming the expected size or the first invalid pixel (e.g. `pixels[17] must be a "#rrggbb" color`).

## Rate limits

| Limit | Window | Scope |
|---|---|---|
| 300 requests | 1 min | per client IP, applied before authentication |
| 60 requests | 1 min | per API key |
| 20 requests | 1 min | per IP, for creating keys (`POST /api/api-keys`) |

Exceeding a limit returns `429` with `code: "TOO_MANY_REQUESTS"`. Standard `RateLimit-*` headers are sent, so clients can back off. With 60 requests per minute per key, a script can push about one frame per second; animations need to stay below that.

## Errors

| Status | When |
|---|---|
| `400` | Invalid body/query (`code: "VALIDATION_FAILED"` with `details`), wrong pixel count, bad image |
| `401` | Missing/malformed `Authorization` header, unknown key, owning user deleted |
| `403` | Key lacks the required scope |
| `404` | User not found, or unknown path |
| `429` | Rate limit hit |
| `500` | Unexpected server error |

## Adding endpoints

- Add routes to `RestDevApi.createRouter()`; the router is mounted in `src/server.ts` under `/api/v1` **before** `extractTokenFromCookie`, so it only ever sees API-key auth.
- Protect write routes with `requireApiScope(...)`. New scopes go into `API_SCOPES` in `src/db/models/apiKey.ts`.
- Validate input with `defineSchema` + `validateBody`/`validateQuery` like the existing routes.
- Tests live in `tests/rest/restDevApi.test.ts` and `tests/rest/restApiKeys.test.ts`.
- Update this file and `openapi.yaml`; `tests/docs/openapi.test.ts` fails when a route or an enum is missing from the spec. Lint it with `bunx @redocly/cli lint docs/openapi.yaml`.
