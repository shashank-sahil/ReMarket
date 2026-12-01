# ReMarket Express API

## Local setup

Use Node.js 22.20 or newer and Docker Compose. Run these commands from this directory.

```sh
npm ci
cp .env.example .env
docker compose up -d
docker compose exec mongo mongosh --quiet --eval 'rs.initiate({_id: "rs0", members: [{_id: 0, host: "localhost:27017"}]})'
docker compose up -d --wait
npm run dev
```

Run the replica-set initialization once per new volume. The second Compose command waits until MongoDB has elected a writable primary. MongoDB's local Docker port binds to loopback. The sample connection string is for the development database running on the same machine as Express.

```sh
curl -fsS http://127.0.0.1:3001/api/v1/health
```

Expected response is `{"data":{"status":"ok"}}`. The server pings MongoDB before it starts listening. The endpoint checks the running Express process. To stop the local database and keep its volume, run `docker compose stop`.

## Staging and production

Run `npm ci --omit=dev` and `npm start`. Inject environment variables through the deployment platform.

| Variable | Value |
|---|---|
| `APP_ENV` | `staging` or `production` |
| `HOST` | Defaults to `0.0.0.0` for deployed environments |
| `PORT` | HTTP port, defaults to `3001` |
| `MONGODB_URI` | Private connection string for that environment's authenticated replica set |
| MONGODB_DATABASE | Dedicated database for this environment |
| FRONTEND_ORIGIN | Exact HTTPS frontend origin |
| API_ORIGIN | Exact HTTPS API origin, required when Google is configured |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET | Server-only OAuth credentials |

## Sign-in and account settings

Start the React shell from the repository root in another terminal.

```sh
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. The shell calls `http://localhost:3001/api/v1` by default. Configure `VITE_API_ORIGIN` if the API runs elsewhere. Configure static hosting to serve `index.html` for browser routes, including `/auth/callback`.

- To test Google sign-in, create a Google OAuth web client. Register `http://localhost:3001/api/v1/auth/google/callback` as an authorized redirect URL and put the client ID and secret in the backend's `.env`. Restart Express before trying the button.
- For local phone sign-in and phone changes, use an E.164 test number and code `0000`. The local template opts in. The API requires loopback hosts and local mode for this option. SMS endpoints return `503 PROVIDER_UNAVAILABLE` when the local option is disabled. A deployed SMS provider can be connected without changing these routes.
- The account screen supports address editing, phone verification, linking Google to a phone-first account, and sign-out. Sessions expire after seven days of inactivity with a 30-day absolute limit.

## Database setup and tests

Startup applies the idempotent, versioned setup in [001-foundation.js](src/database/001-foundation.js). It creates the account validator, unique identity and store handle indexes, owner and store lookup indexes, and expiration indexes for temporary authentication records. The API uses one user document for sign-in identities, private profile fields, and the store allowance. Stores reference `ownerId` and listings reference `storeId`. Store and listing writes will enforce ownership when those endpoints are introduced.

Run the backend tests from this directory with the local replica set running. The integration suite creates and removes its own temporary database.

```sh
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true' npm test
```

The integration tests cover local OTP, identity conflicts, profile updates, session renewal and logout, and Google redirect and invalid-state handling. A successful Google callback needs a configured OAuth client and a real account.

See [staging and launch checks](STAGING.md) for the marketplace smoke tests, deployment dependencies, and load targets.

## Local image uploads

Authenticated sellers can send a JPEG, PNG, or WebP file up to 5 MiB using
`POST /api/v1/uploads` with multipart fields `file` and `purpose`. Use
`store_banner` for store banners or `listing_image` for listing photos.
Preview the returned URL. Send up to five listing photo IDs in display order
using `imageUploadIds`, or send one store banner ID using `bannerUploadId`.
Send an empty gallery array or a null banner ID to remove images. See the
[upload contract](../API_V1.md#image-uploads) for routes and response codes.

Express stores local image bytes in the ignored `backend/.local-uploads/`
directory. MongoDB records ownership and attachments. Unattached previews
expire after 24 hours. Replaced and removed images become unavailable
immediately and their files are swept by the local API. Keep the directory
alongside the local MongoDB volume if you want to preserve attachments across
restarts. Deployed environments still need an object storage adapter.
