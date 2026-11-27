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
| `MONGODB_DATABASE` | Database name, for example `remarket_staging` or `remarket_production` |

## Database setup

The foundation starts with an empty database. The Compose file is the versioned local replica-set setup. MongoDB materializes the application database when the first feature writes data or creates a collection. Add versioned collection validation and indexes with each feature. Sign-in identities and store handles will get unique indexes when their collections are introduced.

The initial model uses users as the account root. Sign-in identities, profiles, and entitlements reference a user ID. Stores reference their owner ID, and listings reference their store ID. The API will validate references and enforce ownership when those write endpoints are added.
