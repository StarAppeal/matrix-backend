# Matrix Backend

REST API and WebSocket server for the 64×64 LED matrix project. It stores users and their matrix settings, talks to the matrix controllers (ESP32 / local / preview) over WebSocket, polls external data (Last.fm, OpenWeatherMap) and serves the web/mobile app and the admin dashboard.

Part of [`ledmatrix-deployment`](../), which runs it together with MongoDB, the frontend, the admin dashboard and the preview sidecar.

## Stack

- [Bun](https://bun.sh) + TypeScript
- Express 5, `ws`
- MongoDB via Mongoose (replica set required for change streams)
- S3-compatible storage (`@aws-sdk/client-s3`), `sharp` for image processing
- Winston for logging, Vitest for tests

## Getting started

### Recommended: the full stack

The easiest way is the compose setup in the parent repo, which also starts MongoDB as a replica set:

```bash
cd ..
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

The API is then reachable at `http://localhost:8080/api` (via nginx) or directly at `http://localhost:3000/api`.

### Standalone

Requires Bun and a reachable MongoDB replica set and S3 bucket.

```bash
bun install
# set the env vars below (e.g. in a .env file)
bun run dev
```

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `FRONTEND_URL` | yes | Origin of the web app, used for CORS (must be a valid URL) |
| `EXTRA_ALLOWED_ORIGINS` | no | Comma-separated origins that may send cookie-authenticated writes besides `FRONTEND_URL` (e.g. a local Vite dev server) |
| `SECRET_KEY` | yes | JWT signing secret, at least 32 characters |
| `DB_CONN_STRING` | yes | MongoDB connection string, needs `?replicaSet=rs0` |
| `DB_NAME` | yes | MongoDB database name |
| `S3_ENDPOINT` | yes | S3-compatible endpoint |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | yes | S3 credentials |
| `S3_BUCKET_NAME` | yes | Bucket for uploaded images |
| `LAST_FM_API_KEY` | yes | Last.fm API key (music mode) |
| `OWM_API_KEY` | yes | OpenWeatherMap API key (clock/weather, location search) |
| `PORT` | no | HTTP port, default `3000` |
| `NODE_ENV` | no | `development` (default), `test` or `production` |
| `APP_USER_AGENT` | no | User agent for outgoing HTTP requests, default `LEDMatrixApp/1.0` |
| `PREVIEW_SIDECAR_URL` | no | Internal address of the preview sidecar for the deep health check, default `http://ledmatrix-preview-sidecar:8765` |

The config is validated at startup; a missing required variable stops the server with an error.

## Scripts

| Command | Description |
|---|---|
| `bun run dev` | Watch mode |
| `bun run start` | Run once (used in the Docker image) |
| `bun run build` | Type-check `src` (`tsc --noEmit`) |
| `bun run typecheck` | Type-check `src` and `tests` |
| `bun run lint` / `lint:fix` | ESLint |
| `bun run format` | Prettier on `src/**/*.ts` |
| `bun run test` | Run all tests (Vitest) |
| `bun run test:watch` / `test:coverage` | Watch mode / coverage report |

Run a single test file with `bun run vitest run tests/rest/restUser.test.ts` (add `-t "name"` for a single test).

## Project structure

```
src/
├── index.ts          # Bootstrap: loads config, connects to MongoDB, wires services
├── server.ts         # Express app, middleware, route mounting, graceful shutdown
├── config/           # Env validation (config.ts) and constants
├── db/models/        # Mongoose models (user, device, apiKey, pixelFrame, tamagotchi, file, ...)
├── rest/             # One class per resource with createRouter(); middleware/ and utils/
├── services/         # External APIs, polling services, S3, images; services/db/ for MongoDB access
├── websocket/        # WebSocket server, auth, heartbeat, events/, listeners/, coordinators/
├── utils/            # Event bus, JWT/device auth, hashing, HTTP client, logger, ...
├── interfaces/, types/
tests/                # Mirrors src/
docs/                 # Additional documentation
```

## REST API

All routes live under `/api`. Responses use a common envelope (except `/api/healthz`, see below):

```jsonc
{ "ok": true, "data": { ... } }
{ "ok": false, "data": { "message": "...", "code": "...", "details": ... } }
```

Authentication is a JWT, sent either as the `auth-token` cookie (web app) or as `Authorization: Bearer <jwt>`. Everything except `/api/auth`, `/api/device`, `/api/usage`, `/api/v1` and `/api/healthz` requires it.

| Prefix | Auth | Purpose |
|---|---|---|
| `/api/healthz` | – | Health check, see below |
| `/api/auth` | – | `register`, `login`, `logout`, `token` |
| `/api/usage` | – | Anonymous daily counters from the landing page (`landing_view`, `interest_click`); demo starts are counted by the server |
| `/api/user` | JWT | Own profile (`/me`), location, Last.fm username, matrix state, password |
| `/api/storage` | JWT | Upload, list, delete images; get signed URLs |
| `/api/preview` | JWT | Matrix frame previews: S3 images (`/s3`) and the built-in music demo cover (`/music-demo`) |
| `/api/pixel` | JWT | Read/write the user's pixel drawing |
| `/api/location` | JWT | City search (OpenWeatherMap) |
| `/api/tamagotchi` | JWT | Pet state and actions (`feed`, `play`, `clean`, `awake`, `sleep`, `revive`) |
| `/api/devices` | JWT | Manage matrix devices: pair, rename, delete, virtual devices, preview sessions, Wi-Fi reset |
| `/api/device` | device secret / token | Device-side pairing and `/me` |
| `/api/api-keys` | JWT | Manage API keys for the developer API |
| `/api/admin` | JWT (admin) | Stats, usage counters of the last 30 days, user management, WebSocket clients, tamagotchis |
| `/api/v1` | API key | **Developer API**, see [docs/dev-api.md](docs/dev-api.md) |

### Health check

- `GET /api/healthz` answers `{ "status": "ok" }` as long as the process runs; Docker uses it.
- `GET /api/healthz?deep=1` (or `deep=true`) is meant for an external monitor and answers
  `{ "status": "ok" | "degraded" | "down", "checks": { "database", "preview", "capacity" } }`:
  - `database`: Mongo ping within 3 s; `down` makes the whole status `down` and the response a `503`.
  - `preview`: the sidecar's `/healthz` says the preview service is connected (`unknown` if the sidecar can't be reached).
  - `capacity`: `full` when all virtual matrix sessions are taken or the guest limit was hit in the last 10 minutes.
  - Anything but `ok` in `preview` or `capacity` gives `degraded` with a `200`. The result is cached for 15 s.

For request/response details see the router classes in `src/rest/` and their tests in `tests/rest/`.

## Developer API

A key-authenticated API for driving your own matrix from scripts (show text, images or raw pixels). Full documentation: **[docs/dev-api.md](docs/dev-api.md)**.

## WebSocket

The WebSocket server shares the HTTP port; clients connect via `/api/ws` (proxied by nginx). The handshake requires `Authorization: Bearer <token>`, where the token is either a user JWT or a device token (`dev_...`).

- Client → server: `GET_SETTINGS`, `GET_STATE`, `SUBSCRIBE`, `UNSUBSCRIBE` (topics `clock`, `music`, `tamagotchi`)
- Server → client: `SETTINGS`, `STATE`, `MUSIC_UPDATE`, `WEATHER_UPDATE`, `TAMAGOTCHI_UPDATE`, `WIFI_RESET`

Internally, REST handlers and services emit events on `utils/eventBus.ts`; listeners in `websocket/listeners/` forward them to the connected clients, and `pollingCoordinator` starts/stops the per-user polling depending on subscriptions.

## Deployment

Every push to `main` builds and deploys the Docker image via `.gitea/workflows/deploy.yml`. The image runs `bun run src/index.ts` on port 3000.

## License

[MIT](LICENSE)
