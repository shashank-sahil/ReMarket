# ReMarket v1 frontend integration notes

Use [API_V1.md](API_V1.md) as the source for routes, request and response shapes, and status codes. The 29 planned endpoints cover the agreed v1 flows. The Express foundation currently serves the health endpoint. Use mocks for routes while their backend milestones are in progress.

## Local integration and sessions

- Run React at `http://localhost:5173` and use `http://localhost:3001/api/v1` as the API base URL. Use `localhost` consistently in browser URLs. Configure Express CORS for the exact frontend origin.
- Use `credentials: "include"` for API requests. On `401 AUTH_REQUIRED`, clear cached account data and reopen sign-in. Clear account data on logout as well.
- Keep marketplace routes signed-in only. When someone opens a shared store or listing URL while signed out, preserve the internal destination through sign-in and return them to it. Resolve stores with `GET /stores/by-handle/{handle}` and listings with `GET /listings/{listingId}`. Fetch the listing's store with `GET /stores/{storeId}` for the hall and pickup note.

## Search and dashboard data

- Debounce text search by 350 ms. Reset pagination when the query, filters, or sort changes. Cancel superseded requests or ignore their responses so older results cannot replace newer ones.
- Cache categories and `GET /me` per session. Refresh `/me` after sign-in, identity linking, profile edits, phone verification, and store creation or deletion. Fetch listings for the selected store with the existing store listings endpoint.
- Gate store creation using `entitlements.canCreateStore`. Explain the specific blocker from the account data, including account type, email or phone verification, or the store limit. Show `storeCount / storeLimit` where quota is relevant.

## Verification and uploads

- Disable OTP request and confirmation buttons while a request is in flight. Honor `resendAvailableAt` and the `Retry-After` header on `429` responses. The backend enforces limits and exposes `Retry-After` through CORS.
- The fixed `0000` code is for isolated local development. Use mocks during frontend development as needed. Public signup requires real verification. Keep OTP inputs as strings.
- Preview uploads using the returned URL and submit the upload ID when saving. Unattached uploads expire. Attached images remain readable while referenced by a store or listing.

## Staging performance targets

Use provisional targets of **p95 below 500 ms** and **unexpected server errors below 0.5%** for ordinary API reads. Model 2,500 active users as the baseline and 3,000 as the upper scenario, with realistic pauses and a short burst of shared-link traffic. Record the achieved request rate and measure third-party provider latency separately. Show a pending state for provider-backed flows that take several seconds.

## Pickup and feature scope

For v1, display the store's hall and seller-provided pickup note. The open product decision is whether buyers need a way to arrange pickup. If needed, the proposed minimal addition is an optional seller-provided contact field visible to signed-in buyers through the existing store routes. Account verification email and phone stay private. Wait for agreement on the field before adding it to the UI.

Keep sold or reserved status, guest browsing, aggregate seller listings, messaging, orders, payments, plan upgrades, saved items, reporting, and identity unlinking out of the current build. Account deletion is a separate launch decision.
