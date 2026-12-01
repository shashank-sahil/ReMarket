# ReMarket API v1

Proposed contract between the standalone React frontend and the Express API running on Node.js. The endpoints below are planned. Each environment starts with fresh accounts, MongoDB collections, and media storage.

## Integration conventions

- Configure the React app with the environment's public API origin. All routes below are relative to `/api/v1` on that origin.
- Use JSON with `Content-Type: application/json` for request bodies, except for uploads. JSON successes use `{ "data": ... }`. A `204` response has an empty body.
- Browser auth uses an HttpOnly session cookie. Use `credentials: "include"` on API fetches. In staging and production, use HTTPS and host the frontend and API on the same site, for example sibling subdomains. The API allows credentialed requests only from configured frontend origins and checks the request origin for browser writes. Keep frontend origin configuration separate per environment.
- IDs are opaque strings. Pass them back exactly as returned by the API. Dates are UTC ISO 8601 strings. Optional image URLs and unavailable contact fields are `null`. Empty optional text is represented by `""`.
- For list endpoints, pass `limit` (default 20, maximum 100) and the previous response's opaque `cursor`. Responses are `{ "data": [...], "page": { "nextCursor": null } }` on the final page. Reset the cursor when changing filters or sort. The default sort is newest first with a stable ID tie-breaker.
- PATCH bodies contain only the fields to change. Use `null` to remove an image and `""` to clear optional text. Ownership, verification status, account type, and entitlements are server-controlled.

## Health and sign-in

| Method and route | Access | Request and response |
|---|---|---|
| `GET /health` | Public | `200` with `data.status: "ok"` when the API is running. |
| `GET /auth/google/start` | Public | Open via browser navigation. `302` to Google. |
| `GET /auth/google/callback` | Google redirect | The API validates the OAuth callback, creates or resolves the account, and sets the session cookie. `302` to the configured frontend `/auth/callback` route. On failure, redirects there with `?error=GOOGLE_SIGN_IN_FAILED`. |
| `POST /auth/phone/challenges` | Public | Send `{ "phone": "+919876543210" }` to request an SMS sign-in code. `201` with an `OtpChallenge`. |
| `POST /auth/phone/challenges/{challengeId}/verify` | Public | Send `{ "code": "123456" }`. `200` with `Me` and a session cookie. |
| `POST /auth/logout` | Session if present | Clears the cookie and revokes the current session if present. `204`. |

For local development, the API can opt in to a fixed phone code of `0000` with loopback-only configuration. Until a real SMS provider is connected, deployed phone challenge routes return `503 PROVIDER_UNAVAILABLE`.

Both sign-in paths create a new account on first verified sign-in and reuse the matching identity on subsequent sign-ins. Sessions are renewed by the API while valid. An expired session returns `401 AUTH_REQUIRED` and the frontend can reopen sign-in. Keep OTPs as strings so leading zeros survive.

After successful Google sign-in, call `GET /me`. Route users to `/kgpians` or `/nonkgpians` based on the returned `accountType`. Only verified addresses at `iitkgp.ac.in` or its subdomains qualify as KGPian. Phone-only signup starts as non-KGPian. To upgrade a phone-first account, link Google while signed in.

## My account

| Method and route | Request and response |
|---|---|
| `GET /me` | `200` with `Me`. |
| `PATCH /me/profile` | Send `{ "address": "Hall E, Room 210" }` (up to 300 characters). `200` with updated `Me`. |
| `GET /me/entitlements` | `200` with `Entitlements`. This is also included in `Me`. |
| `GET /me/google/start` | Browser navigation with the current session. `302` to Google and then through the same API callback. Links the verified Google identity to the current account. An identity already linked to another account redirects to `/auth/callback?error=IDENTITY_IN_USE`. |
| `POST /me/phone/challenges` | Send `{ "phone": "+919876543210" }` to add or change the account phone. `201` with an `OtpChallenge`. |
| `POST /me/phone/challenges/{challengeId}/verify` | Send `{ "code": "123456" }`. `200` with updated `Me`. Until verification succeeds, the existing phone remains in place. A phone belonging to another account returns `409 IDENTITY_IN_USE`. |

```ts
type AccountType = "kgpians" | "nonkgpians";

type Entitlements = {
  storeLimit: number; // 1–5
  storeCount: number;
  canCreateStore: boolean; // KGPian, verified email and phone, capacity available
};

type Me = {
  id: string;
  accountType: AccountType;
  fullName: string;
  avatarUrl: string | null;
  email: string | null;
  emailVerified: boolean;
  phone: string | null; // E.164
  phoneVerified: boolean;
  address: string;
  entitlements: Entitlements;
};

type OtpChallenge = {
  id: string;
  expiresAt: string;
  resendAvailableAt: string;
};
```

For phone sign-in or phone changes, request a fresh challenge with the same endpoint after `resendAvailableAt`. Use the newest challenge ID. Name and email are provider-managed. Keep personal contact fields and the profile address out of marketplace responses.

## Marketplace browsing and search

Both account types can use these routes after signing in.

| Method and route | Query or response |
|---|---|
| `GET /stores/categories` | `200` with the allowed category strings for filters and forms. |
| `GET /stores` | Paginated `Store[]`. Optional `q` searches name, handle, description, and category. Optional `category` filters by an allowed category. |
| `GET /stores/{storeId}` | `200` with a `Store`, using the store's `id` field. |
| `GET /stores/by-handle/{handle}` | `200` with a `Store`, using the handle without `@`. Useful for store links. |
| `GET /stores/{storeId}/listings` | Paginated `Listing[]` for one store. |
| `GET /listings` | Paginated `Listing[]` for Explore and Search. Optional `q`, `category`, `condition`, `minPricePaise`, `maxPricePaise`, and `sort`. Sort values are `newest`, `price_asc`, and `price_desc`. |
| `GET /listings/{listingId}` | `200` with one `Listing`. |

Listing search matches item name, description, condition, store name, and category. Text searches are case-insensitive. Category on a listing filter refers to its store. Price bounds are inclusive and filters combine with AND. An empty result returns an empty array. The initial categories are Campus essentials, Tech & gadgets, Books & notes, Cycles, Room essentials, and Other.

## Seller stores

| Method and route | Request and response |
|---|---|
| `GET /me/stores` | Paginated `Store[]` owned by the signed-in account. |
| `GET /stores/handle-availability?handle=campus-books` | `200` with `{ "available": true }` if unused. Pass optional `storeId` for an owned store being edited to ignore its current handle. Final uniqueness is checked on save. |
| `PATCH /stores/{storeId}` | Owner only. Send a partial `StoreInput`. `200` with the updated `Store`. |
| `POST /store-actions/challenges` | Send a create or delete intent. `201` with a `StoreChallenge` after sending email and SMS codes. |
| `POST /store-actions/challenges/{challengeId}/verify` | Send `{ "emailCode": "123456", "smsCode": "654321" }`. `201` with the created `Store` for create or `204` for delete. |

```ts
type StoreInput = {
  name: string; // 1–60 characters after trimming
  handle: string; // unique, matches ^[a-z0-9-]{3,30}$
  category: string; // from GET /stores/categories
  hall: string; // 1–80 characters after trimming
  tagline?: string; // up to 100 characters
  description?: string; // up to 500 characters
  pickupNote?: string; // up to 160 characters
  bannerUploadId?: string | null;
};

type Store = Omit<Required<StoreInput>, "bannerUploadId"> & {
  id: string;
  bannerUrl: string | null;
  listingCount: number;
  isOwner: boolean; // relative to the signed-in viewer
  createdAt: string;
};

type StoreIntent =
  | { action: "create"; store: StoreInput }
  | { action: "delete"; storeId: string };

type StoreChallenge = OtpChallenge & {
  action: StoreIntent["action"];
  emailHint: string;
  phoneHint: string;
};
```

In isolated local development, the store challenge endpoints use code 0000 for both channels. Deployed verification returns 503 PROVIDER_UNAVAILABLE until real delivery providers are connected. Local development supports new uploads and seeded listing photos.

Submit a `StoreIntent` as the challenge request body. Creating a store requires a KGPian account and available capacity. Creating or deleting requires a verified email and phone. Deletion also requires ownership and deletes the store's listings. Use `listingCount` in the confirmation dialog before requesting codes.

Challenges expire after 10 minutes and are single-use. Verification executes the stored intent, including its original store data. If the form changes or the user requests new codes, start a new challenge after the cooldown and use the new ID. The API rechecks ownership, quota, and handle uniqueness when committing. After success, reload `GET /me` and the relevant store and listing views. If verification times out after submission, reload server state to see whether the operation already completed.

## Seller listings

| Method and route | Request and response |
|---|---|
| `POST /stores/{storeId}/listings` | Owner with verified phone. Send `ListingInput`. `201` with the created `Listing`. |
| `PATCH /listings/{listingId}` | Store owner. Send a partial `ListingInput`. `200` with updated `Listing`. The listing stays in its original store. |
| `DELETE /listings/{listingId}` | Store owner. `204`. |

```ts
type Condition = "Like new" | "Good" | "Well used";

type ListingInput = {
  name: string; // 1–80 characters after trimming
  pricePaise: number; // integer, 0–9_999_999_999
  condition: Condition;
  description?: string; // up to 500 characters
  imageUploadIds?: string[]; // up to five unique upload IDs in display order
  imageUploadId?: string | null; // legacy single-photo input
};

type Listing = Omit<Required<ListingInput>, "imageUploadId" | "imageUploadIds"> & {
  id: string;
  storeId: string;
  store: { id: string; handle: string; name: string; category: string };
  imageUrl: string | null;
  imageUrls: string[]; // gallery in display order
  imageUploadIds: string[]; // saved upload IDs in the same order
  createdAt: string;
};
```

Use `imageUrl` for the cover and `imageUrls` for the gallery. Local fixtures return URLs under `/api/v1/fixture-images/`.

Prices are in INR. Send integer paise, for example `49950` for ₹499.50. Convert the input decimal string to paise and divide by 100 for display. A zero-priced listing is allowed.

## Image uploads

| Method and route | Request and response |
|---|---|
| `POST /uploads` | Seller session. Send `multipart/form-data` with `file` and `purpose` (`store_banner` or `listing_image`). `201` with `{ "id": "<upload-id>", "url": "<image-url>", "expiresAt": "<UTC timestamp>" }`. |
| `DELETE /uploads/{uploadId}` | Upload owner. Discard an unattached upload. `204`. An attached upload returns `409 UPLOAD_IN_USE`. |

Local uploads are served by Express. Deployed uploads return `503 PROVIDER_UNAVAILABLE` until object storage is connected. Accept JPEG, PNG, and WebP up to 5 MiB (5,242,880 bytes). Use the returned URL for preview and the ID for saving. Attach only uploads belonging to the signed-in seller and matching the intended purpose. Unattached previews expire after 24 hours. Upload one file per request, then send up to five unique listing photo IDs in `imageUploadIds`. The first photo is the cover. On PATCH, send the full ordered list of retained and new IDs, send `[]` to clear the gallery, or omit the field to leave it untouched. For seeded galleries, `imageUrls` contains the fixture photos and `imageUploadIds` is empty. Sending a gallery replaces the fixture photos. The legacy `imageUploadId` field still accepts a single ID or `null`. Send only one of the two fields. A store accepts one banner ID in `bannerUploadId`, with `null` to remove it. Attached images remain readable by URL. Let the browser set the multipart content type and boundary.

## Error responses

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Check the highlighted fields.",
    "fields": { "handle": "Use 3–30 lowercase letters, numbers, or hyphens." },
    "requestId": "req_123"
  }
}
```

`fields` is optional. Nested inputs use dotted field names such as `store.handle`. Branch on `code` and use `message` for display.

| Status | Codes and frontend handling |
|---|---|
| `400` | `VALIDATION_ERROR` for malformed or invalid input, `INVALID_CURSOR` to restart pagination, `INVALID_CODE` to let the user retry verification. |
| `401` | `AUTH_REQUIRED`. Open sign-in and preserve the user's draft if applicable. |
| `403` | `FORBIDDEN`, `KGPIAN_REQUIRED`, `EMAIL_VERIFICATION_REQUIRED`, `PHONE_VERIFICATION_REQUIRED`. Show the relevant permission or completion step. |
| `404` | `NOT_FOUND`. Resource does not exist or the challenge is unavailable to the caller. |
| `409` | `HANDLE_TAKEN`, `STORE_LIMIT_REACHED`, `IDENTITY_IN_USE`, `CHALLENGE_USED`, `UPLOAD_IN_USE`. Refresh the relevant data or ask the user to change the conflicting field. |
| `410` | `CHALLENGE_EXPIRED`, `UPLOAD_EXPIRED`. Request new codes or upload the file again. |
| `413`, `415` | `FILE_TOO_LARGE`, `BODY_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`. Prompt for a supported image within the size limit. |
| `429` | `RATE_LIMITED`, `ATTEMPTS_EXHAUSTED`. Respect the `Retry-After` header in seconds. For exhausted attempts, request a fresh challenge after the wait. |
| `500`, `503` | `INTERNAL_ERROR`, `PROVIDER_UNAVAILABLE`. Show a recoverable error. For uncertain writes, reload server state before retrying. |

## Frontend flow checklist

1. **Sign in** through Google or SMS, load `Me`, then open the assigned dashboard.
2. **Browse** with the store and listing endpoints. Store pages load the store plus its paginated listings. Search passes the query to `GET /listings`.
3. **Manage contact details** from Me. A verified phone enables listing creation for store owners and is one prerequisite for store verification.
4. **Create a store** by uploading the optional banner, starting a create challenge, verifying both codes, then refreshing My Store and entitlements.
5. **Manage listings** within an owned store. Upload the optional photo before saving, then refresh the store listings.
6. **Delete a store** by showing its listing count, verifying a delete challenge, then clearing the deleted store from the active view.

## Extending v1

New functionality can add endpoints or optional response fields under `/api/v1`. Use a new API version for breaking changes to existing routes or response shapes. Checkout, payments, and plan changes are future features. The v1 frontend reads store entitlements from the API.

Related implementation roadmap [Backend_migration_simplified.md](Backend_migration_simplified.md).
