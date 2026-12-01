# ReMarket staging and launch checks

Express and MongoDB are the backend scope. The frontend engineer owns the production SPA and its deployment. Use [API v1](../API_V1.md) and the [frontend handoff](../FRONTEND_HANDOFF.md) to coordinate integration.

## Local verification

Run this from the repository root after initializing the local replica set using the [backend setup guide](README.md).

    docker compose -f backend/compose.yaml up -d --wait
    TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true' npm test --prefix backend

The integration suite creates and removes a temporary database. It exercises sessions, account updates, store verification, ownership, store and listing browsing, listing writes, and the store deletion transaction. Inspect the response from GET /api/v1/health when starting the real server. The health route checks Express liveness, and startup checks MongoDB access.

## Deploy and smoke-test staging

1. Provision an empty staging MongoDB database on a replica set. Give the API user access to this database and its indexes. Provision a separate object storage bucket for the deployed upload adapter.
2. Deploy Express with APP_ENV=staging and dedicated credentials. Set the HTTPS frontend and API origins. Register the staging OAuth callback in Google. Keep the fixed OTP option disabled.
3. Confirm the API starts and returns 200 from GET /api/v1/health. After real verification providers are integrated, create two staging accounts, including a verified KGPian seller. Test repeat sign-in, Google linking, phone changes, address updates, dashboard routing with the frontend engineer, and logout.
4. Confirm signed-out browsing is denied. Browse and search from both accounts, including shared store links and multiple pages. Test optional media once the deployed object storage adapter is connected.
5. Start and confirm store creation using both verification channels. Repeat with an invalid code, an expired challenge, a reused challenge, and requests at the store limit. Verify the other account cannot modify the store or its listings. Add, edit, and delete listings, then delete the store and confirm its remaining listings disappear.
6. Enable backups on staging and restore one into a separate staging database. Run the smoke checks against the restored environment before accepting the backup procedure.

## Staging load acceptance

Ordinary reads target p95 below 500 ms and an unexpected HTTP 5xx rate below 0.5%. Hold each scenario long enough to collect stable measurements. Use synthetic accounts, storefronts, and listings in staging.

| Scenario | Workload |
|---|---|
| Baseline | 2,500 active sessions with realistic pauses. Mix store and listing reads, paginated browsing, and debounced search. |
| Upper scenario | Repeat with 3,000 active sessions and include a small share of listing writes on owned stores. |
| Shared-link burst | Add a short burst of listing detail and storefront reads over the baseline. |
| Provider flows | Measure Google, verification delivery, and uploads separately from ordinary API reads. Use test recipients and budgeted provider traffic. |

Record request mix, concurrent sessions, achieved request rate, p95, unexpected errors, API CPU and memory, and MongoDB utilization. Include the run date, deployment revision, and dataset size. If targets are missed, inspect slow queries and resource saturation, address the measured bottleneck, and rerun the same scenario.

## Production launch

Provision separate production MongoDB and storage, configure credentials and OAuth, enable monitoring and backups, and deploy the tested API revision. Coordinate the production backend URL with the frontend engineer. Repeat health, signup, and marketplace smoke checks before opening registration.

## Current dependencies

- Live Google sign-in needs the project OAuth credentials and registered callbacks.
- Deployed phone and store-action verification need real delivery providers. The current fixed codes are local only.
- The upload endpoints work locally with files on disk. Deployed environments still need an object storage adapter and bucket.
- Staging and production hosting, replica sets, backups, monitoring, and peak-load results are pending.
