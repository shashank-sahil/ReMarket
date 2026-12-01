# ReMarket — Backend & Platform Development Roadmap

- **Technology stack:** MERN (MongoDB, Express, React, Node.js)
- **Architecture:** Modular monolith
- **Initial deployment:** One Express API service
- **Development branch:** `backend`

---

## 1. Project goals and architectural principles

ReMarket will be rebuilt from scratch using the MERN stack.

The primary engineering priorities are:

1. **Simplicity** — Avoid unnecessary technologies, abstractions, and infrastructure.
2. **Robustness** — Ensure correct behaviour under failures, concurrent requests, and unexpected inputs.
3. **Maintainability** — Keep the code modular, readable, and easy to extend.
4. **Scalability** — Build for the expected workload and scale based on actual measurements.

### Launch assumptions

- Up to 5,000 total accounts.
- Approximately 2,000–3,000 simultaneously active users at peak.
- Start with one deployable Express service.
- Launch with an empty MongoDB database and object storage bucket.
- All accounts are created through the new authentication system.
- Use Google for sign-in. Use fixed code `0000` for isolated local verification while delivery providers are being selected.

### Architectural decisions

- Organize the Express backend by feature using a modular monolithic architecture.
- Share common request validation, authentication middleware, and error handling.
- Build every feature against the agreed API contract in `API_V1.md`.
- Reuse one MongoDB connection pool per API process.
- Store sessions and verification challenges in MongoDB so multiple API instances can handle subsequent requests.
- Store images in object storage, not MongoDB. Serve saved images through their storage URLs.
- Use MongoDB for initial search and verification state.
- Paginate queries and index the filters and sort orders used by the application.

### Performance and scaling strategy

We will not introduce caching, dedicated search infrastructure, or additional services prematurely.

Instead:

1. Model browsing and search using realistic pauses between user actions.
2. Measure requests per second, p95 latency, error rates, API resource usage, and MongoDB load in staging.
3. Include short burst tests.
4. Track third-party provider calls separately.
5. Identify bottlenecks from actual measurements.
6. Tune slow queries and indexes first.
7. Add API capacity when required.
8. Introduce caching or dedicated search only when measurements justify them.

---

## 2. Development workflow

All backend development will happen on the `backend` branch.

We will implement one milestone at a time.

### Development cycle

1. **Define scope:** Share the milestone's objectives and what counts as complete.
2. **Design:** Decide the data flow, files, interfaces, and implementation approach.
3. **Implement:** Use the AI coding agent for small, specific tasks.
4. **Review:** Inspect the generated code and understand the changes.
5. **Verify:** Test the feature through its API or frontend entry point.
6. **Report:** Document what changed, what passed, and any outstanding issues.
7. **Commit:** Commit the verified implementation before moving forward.

### Working rules

- Do not implement multiple unrelated milestones simultaneously.
- Do not introduce unnecessary dependencies or architectural complexity.
- Keep API contract and configuration changes with the feature that requires them.
- Do not consider a feature complete until it has been tested.
- Keep the developer informed about implementation decisions and trade-offs.

---

## 3. Milestone 1 — API and database foundation

**Objective:** Establish a working Express backend connected to a clean MongoDB database.

### Tasks

- [x] Create the Express API service.
- [x] Create `GET /api/v1/health`.
- [x] Configure separate local, staging, and production environments.
- [x] Keep database connection strings and provider secrets exclusively on the server.
- [x] Configure one reusable MongoDB connection pool per API process.
- [x] Connect Express to an empty MongoDB database.
- [x] Establish versioned database setup for collections, validation, and indexes.
- [x] Add collections incrementally as their respective features are implemented.
- [x] Define initial data models for:
  - Users
  - Sign-in identities
  - Profiles
  - Entitlements
  - Stores
  - Listings
- [x] Add unique indexes for sign-in identities and store handles.
- [x] Use document IDs to link stores to owners and listings to stores.
- [x] Validate store and listing references and ownership in the API.
- [ ] Configure MongoDB as a replica set in local, staging, and production environments to support transactions.
- [x] Implement store deletion and associated listing deletion within a MongoDB transaction.
- [ ] Frontend engineer integrates the production React dashboards with the API. The existing local React shell is a test harness.
- [x] Verify that the health endpoint works.
- [x] Verify that startup reports a clear error when configuration is missing or MongoDB is unavailable.

**Reference files:**
- `API_V1.md`
- `legacy/supabase/migrations/202610290001_marketplace.sql`

The local foundation uses [Docker Compose and an empty database](backend/README.md). Staging and production use separately configured replica sets. Startup applies versioned account validation and indexes. A standalone React sign-in and account shell is available. Marketplace dashboard screens, ownership checks, and store deletion transactions will land with their features.

### Milestone acceptance criteria

- Express starts successfully with valid configuration.
- Express connects to an empty MongoDB database.
- `GET /api/v1/health` responds correctly.
- Missing configuration produces a clear startup error.
- MongoDB unavailability is reported clearly.
- Database setup can be applied consistently to a fresh environment.

---

## 4. Milestone 2 — Authentication and sessions

**Objective:** Replace the old authentication system with a new backend-managed authentication flow.

### Tasks

- [x] Select an established authentication library supporting the required authentication and session workflows.
- [x] Implement Google sign-in.
- [ ] Implement SMS OTP sign-in.
- [x] Implement session expiry and renewal.
- [x] Implement sign-out.
- [x] Store sessions and verification challenges in MongoDB.
- [x] Create accounts automatically on the first successful verified sign-in.
- [ ] Ensure subsequent sign-ins using the same Google or phone identity open the same account.
- [x] Connect the frontend sign-in and OAuth callback flows to the backend.
- [x] Implement `GET /me`.
- [x] Use the authenticated account to select the correct frontend dashboard.
- [ ] Implement SMS sign-in after the Google sign-in flow is working.
- [ ] Implement identity linking between Google and phone accounts.
- [x] Require authentication to browse the marketplace.
- [x] Enforce ownership on private records and seller operations.
- [x] Keep entitlements server-controlled.

### Current verification status

The Google OAuth routes use Google's auth library. Local integration tests cover the redirect and invalid callback state. Live Google sign-in was confirmed in the browser. A live account-linking check remains pending. Phone sign-in and phone changes use the local-only fixed code; deployed SMS delivery is pending provider selection. See [local testing instructions](backend/README.md#sign-in-and-account-settings).

### Profile and verification support

- [x] Support address updates.
- [x] Support verified phone-number changes.
- [x] Display account information under **Me → Personal info**.
- [x] Return the profile, account type, and store limit through `GET /me`.

**Reference files:**
- `legacy/components/auth-dialog.tsx`
- `legacy/app/auth/callback/page.tsx`
- `legacy/supabase/migrations/202610290002_iitkgp_email_domains.sql`
- `legacy/components/phone-verification.tsx`

### First milestone acceptance criteria

A local Express API running on the `backend` branch, backed by MongoDB, where:

- A user can sign in.
- A user can call `GET /me`.
- The API returns the correct profile, account type, and store limit.

### Account milestone acceptance criteria

- Google and SMS identities resolve to the correct existing account.
- Session creation, renewal, expiry, and logout work correctly.
- Account linking works without creating duplicate accounts.
- Profile and account information are returned correctly.

---

## 5. Milestone 3 — Store management and verification

**Objective:** Implement secure seller store creation, editing, and deletion.

### Store data and ownership

- [x] Model stores with a unique handle.
- [x] Associate each store with its owner's document ID.
- [x] Validate references in the API.
- [x] Enforce owner-only store edits.
- [x] Implement store creation and deletion through the API.
- [x] Delete a store and its associated listings within the same MongoDB transaction.

### Store verification

- [x] Require a verified email address and verified phone number before store creation.
- [x] Require fresh verification codes for both channels.
- [ ] Connect real email and SMS delivery. Local development verifies both channels with the fixed test code.
- [x] Bind each verification challenge to:
  - The authenticated user.
  - The intended operation.
  - The exact store details being approved.
- [x] Maintain the existing 10-minute challenge expiry.
- [x] Limit verification attempts.
- [x] Ensure a successful challenge can only be used once.
- [x] Consume the challenge and complete the store operation within one database transaction.
- [x] Enforce store limits safely under concurrent requests.

### Milestone acceptance criteria

- Eligible users can create stores.
- Store handles remain unique.
- Only owners can edit or delete their stores.
- Unverified users cannot create stores.
- Expired, reused, or invalid verification challenges are rejected.
- Concurrent requests cannot bypass store limits.
- Store deletion correctly removes associated listings.

---

## 6. Milestone 4 — Staging integration and production readiness

**Objective:** Verify the entire application using clean environments and realistic workloads.

### Local readiness and deployment handoff

- [x] Verify store and listing browsing, search, seller writes, and transaction behavior against a local MongoDB replica set.
- [x] Verify signed-in access and ownership with separate local accounts.
- [x] Verify local upload previews, store banner and listing photo attachment, replacement, and removal.
- [x] Define provisional read latency and error-rate targets and a staging load profile.

See the [staging and launch checks](backend/STAGING.md) for environment dependencies, smoke tests, and load scenarios. The staging checks below require a deployed API and database. Production frontend deployment is owned by the frontend engineer.

### Staging environment

- [ ] Start staging with an empty MongoDB database and object storage bucket.
- [ ] Create test accounts through Google and SMS.
- [ ] Verify subsequent sign-ins using those accounts.
- [ ] Verify dashboard routing.
- [ ] Test address updates.
- [ ] Test phone verification.
- [ ] Test marketplace browsing.
- [ ] Test uploads.
- [ ] Test store creation and deletion.
- [ ] Test listing creation, editing, and deletion.
- [ ] Use two separate accounts to verify ownership and access restrictions.

### Load and performance testing

- [ ] Define latency and error-rate targets before testing.
- [ ] Create a realistic load profile covering browsing, search, and seller writes.
- [ ] Test the expected peak workload.
- [ ] Include a short burst test.
- [ ] Measure requests per second, p95 latency, error rates, API resource usage, and MongoDB load.
- [ ] Track external provider calls separately.
- [ ] Record test results.
- [ ] Fix bottlenecks that prevent the application from meeting the defined targets.

### Production preparation

- [ ] Provision an empty production MongoDB database.
- [ ] Provision the production object storage bucket.
- [ ] Configure provider credentials and OAuth callback URLs.
- [ ] Configure production monitoring.
- [ ] Configure automated database backups.
- [ ] Test restoring a backup in staging.
- [ ] Deploy the Express API.
- [ ] Point the production React frontend to the production API.
- [ ] Run a production signup smoke test.
- [ ] Run a marketplace browsing smoke test.
- [ ] Open registration only after successful verification.

### Final acceptance criteria

- The application works using a clean staging environment.
- Authentication and marketplace workflows pass end-to-end tests.
- Ownership and verification rules are enforced.
- Load testing demonstrates acceptable performance against the agreed targets.
- Production configuration, backups, and monitoring are in place.
- Production signup and marketplace smoke tests pass.

---

## 7. Definition of done

A milestone is complete only when:

- [ ] Its agreed scope has been implemented.
- [ ] The code follows the existing project architecture.
- [ ] Request validation and authorization are implemented where required.
- [ ] Errors are handled consistently.
- [ ] Relevant tests pass.
- [ ] The feature has been verified through its API or frontend entry point.
- [ ] The implementation has been reviewed.
- [ ] Changes are committed to the `backend` branch.
- [ ] Remaining limitations and decisions are documented.

---

## 8. Guiding principle

**Build the simplest system that reliably meets the actual requirements.**

Do not optimize for hypothetical future scale. Do not introduce complexity without a measurable reason.

Complete one milestone, verify it, document it, and only then move forward.

ReMarket should be easy to understand, easy to debug, reliable under its expected workload, and straightforward to extend as the application grows.
