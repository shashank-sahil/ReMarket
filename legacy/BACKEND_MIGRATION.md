# ReMarket backend build checklist

Build ReMarket on the MERN stack. A standalone React frontend calls an Express API running on Node.js. Launch with an empty MongoDB database and object storage. All accounts are created through the new authentication system at signup. Use Google, Resend, and Twilio for sign-in or message delivery as appropriate.

## Architecture and launch assumptions

- Start with one deployable Express service and organize it by feature. Keep request validation, auth middleware, and error handling shared where features use the same rules. Build each feature against [API v1](API_V1.md).
- Reuse a MongoDB connection pool per API process. Store sessions and verification challenges in MongoDB so another API instance can handle the next request. Use object storage for images and serve saved images from their storage URLs.
- Keep queries paginated and index the filters and sort orders used by the app. Start with MongoDB for search and verification state.
- Plan for up to 5,000 total accounts and 2,000–3,000 simultaneously active users at peak. Model browsing and search with realistic pauses between actions. Measure requests per second, p95 latency, errors, API resource use, and MongoDB load in staging. Include a short burst test and track provider calls separately.
- Use those measurements to decide what to scale first. Tune slow queries and indexes, then add API capacity if the service needs it. Add caching or dedicated search only when measurements identify a need.

## How we’ll work

Implement one milestone at a time on the `backend` branch. Start each milestone by sharing its scope and what will count as done. Verify the feature through its API or frontend entry point, then share what changed, what passed, and any decisions that affect the next milestone. Keep config and API contract changes with the feature that needs them.

## 1. Set up the API and database

- [ ] Create the Express API service, a health endpoint, and separate local, staging, and production configuration. Keep the MongoDB connection string and provider secrets on the server.
- [ ] Connect Express to an empty MongoDB database. Version the setup for collections, validation, and indexes, and add each collection when its feature needs it. Use a replica set in each environment to support transactions.
- [ ] Verify that `GET /api/v1/health` responds and that startup reports a clear error when configuration is missing or MongoDB is unavailable.

Reference [the current app's data fields and constraints](supabase/migrations/202610290001_marketplace.sql).

## 2. Implement authentication and sessions

- [ ] Use an established auth library for Google sign-in, SMS OTP sign-in, session expiry and renewal, and sign-out.
- [ ] Create accounts on first verified sign-in. Test that signing in again with the same Google or phone identity opens the same account.
- [ ] Set up the standalone React shell and connect Google sign-in, its callback, and `GET /me` as the first end-to-end flow. Add SMS sign-in and identity linking once that flow works.

Reference [the sign-in dialog](components/auth-dialog.tsx) and [the callback page](app/auth/callback/page.tsx).

## 3. Implement profiles, account types, and permissions

- [ ] Provision a profile and a default one-store entitlement at signup. Enforce store limits on the server, with an upper limit of five under the current rules.
- [ ] Derive KGPian status on the server from a verified email at `iitkgp.ac.in` or a subdomain. Reject lookalike domains. Allow only KGPians to create stores.
- [ ] Require sign-in to browse. Enforce ownership on private records and seller writes. Keep entitlements writable only through trusted backend operations.
- [ ] Support address updates and verified phone changes in **Me → Personal info**. Return the profile, account type, and store limit from `GET /me`.

**Account milestone** — A signed-in user can call `GET /me` and receive the correct profile, account type, and store limit.

Reference [the domain rules](supabase/migrations/202610290002_iitkgp_email_domains.sql) and [the phone verification UI](components/phone-verification.tsx).

## 4. Add marketplace browsing and search

- [ ] Add endpoints for browsing stores and listings and viewing a seller's inventory. Wire both dashboards to the API.
- [ ] Use MongoDB for marketplace search and cursor pagination. Index the fields used for filtering and sorting, and preserve the current case-insensitive search behavior.
- [ ] Verify that both account types can browse and that signed-out requests are denied.

Reference [the current marketplace data loader](utils/supabase/marketplace.ts).

## 5. Add image storage

- [ ] Set up object storage for store banners and listing photos. Provide authenticated uploads with owner-scoped writes and preserve the current public image access.
- [ ] Enforce JPEG, PNG, and WebP support and the existing 5 MB limit.
- [ ] Store the new image references when a seller uploads a banner or listing photo. Verify that the images load in both dashboards.

Reference [the current storage policies](supabase/migrations/202610290001_marketplace.sql).

## 6. Add store management and verification

- [ ] Model stores with a unique handle and an owner document ID. Validate references in the API. Delete a store and its listings in the same transaction.
- [ ] Implement owner-only store edits and move the create/delete flow into the API. Require the account's verified email and phone, then verify fresh codes for both channels. Resend and Twilio can continue to deliver the codes.
- [ ] Bind each challenge to the user, operation, and exact store details. Keep the current 10-minute expiry, limit attempts, and accept a successful challenge only once.
- [ ] Consume the challenge and complete the store operation in one database transaction. Enforce the store limit safely under concurrent requests.
- [ ] Test wrong and expired codes, challenge reuse, attempts to edit or delete someone else's store, and simultaneous create requests at the store limit.

Reference [the store action handler](supabase/functions/store-action/handler.mjs), [the verification migration](supabase/migrations/202610290003_store_action_verification.sql), and [provider setup](STORE_VERIFICATION_SETUP.md).

## 7. Add listing management

- [ ] Add create, edit, and delete endpoints. Require a verified phone to create a listing and check store ownership on every listing write.
- [ ] Connect listing photos to the upload flow. Verify that a seller's changes appear in the other dashboard and that another account cannot edit or delete the listing.

Reference [the seller dashboard](components/kgpian-dashboard.tsx) and [the listing policies](supabase/migrations/202610290001_marketplace.sql).

## 8. Verify and launch

- [ ] Start staging with an empty database and storage bucket. Create test accounts through Google and SMS, and test sign-in again with those accounts.
- [ ] Verify dashboard routing, address updates, phone verification, browsing, uploads, store creation and deletion, and listing changes. Use two accounts to check ownership and access rules.
- [ ] Run the staging load test with a realistic peak mix of browsing, search, and seller writes. Set latency and error targets before the test, record the results, and fix bottlenecks that prevent the app from meeting those targets.
- [ ] Provision the empty production database and bucket. Configure provider credentials and callback URLs, monitoring, and database backups. Test restoring a backup in staging.
- [ ] Deploy the API and point the production frontend at it. Run a signup and marketplace smoke test before opening registration.

## Later milestone

Build server-controlled store entitlements as part of the initial backend. Add checkout and verified payment webhooks when paid plans are ready.

Reference [the current plan behavior](SUPABASE_SETUP.md).
