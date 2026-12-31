# Adlix — Cross-Platform AI Chat Workspace

**Document:** Implementation Plan  
**Revision:** 2.0 — consolidated architecture and security revision  
**Reviewed:** 31 December 2026  
**Status:** Approved for implementation, subject to the pre-flight checks in Section 19  
**Product targets:** Web, Windows/macOS/Linux desktop, Android APK  
**Primary constraint:** Free-tier-first infrastructure; no paid dependency is silently enabled

---

## 0. Decision Summary

This document replaces the earlier implementation plan. It retains the original Adlix product scope and the approved architecture while incorporating the additional product decisions and security corrections below.

### Approved decisions

1. **Frontend:** Next.js App Router, exported as static files (`out/`). The same static frontend is hosted on Cloudflare Pages and embedded in Tauri desktop and Capacitor Android builds.
2. **Backend:** Cloudflare Workers provide the production `/api/*` contract. Local development uses Express as a compatible backend implementation. The client never contains server provider secrets.
3. **Authentication:** Supabase Auth with six-digit email OTP and Google OAuth. Guest mode remains available without creating an account.
4. **Server-managed AI routing:** Groq is the primary provider, OpenRouter free routing and Gemini are fallback providers. Model IDs must be allowlisted and verified against the current provider catalog before release.
5. **Quota policy:** Guests receive five AI messages per UTC day, keyed by a privacy-preserving IP hash. Signed-in Free users receive an initial configurable allowance of **25,000 tokens per rolling five-hour window**. A request using a valid user-selected BYOK credential bypasses Adlix's server-managed token quota, but remains subject to the external provider's own limits and terms.
6. **Usage accounting:** A database reservation is acquired atomically before every server-managed AI call. Actual input/output usage is settled after the response. Provider failures, retries, cancellations, and uncertain timeouts have explicit accounting rules.
7. **Attachments:** Supabase Storage uses private buckets, per-user and per-conversation RLS, server-side validation, and short-lived signed access. Cloud attachment uploads require sign-in.
8. **Web search:** Tavily Search API is the selected provider. The initial integration uses Basic Search only, one credit per successful search request. The Free Researcher allowance is currently 1,000 credits/month with no credit card required and a documented 100 requests/minute rate limit. Search fails visibly when unavailable or exhausted; no mock results are permitted.
9. **Big models:** Guest users cannot select them. Signed-in users can select the larger server-managed models while still consuming the Free-user quota. Valid BYOK users can select compatible models supported by their own provider credentials.
10. **Security priority:** Authentication, authorization, data isolation, abuse controls, secret management, and safe file handling are implementation gates—not post-launch tasks.

### Configuration defaults to begin implementation

All limits below must be configuration-driven, not hard-coded across the codebase.

| Setting | Initial value | Notes |
|---|---:|---|
| Guest AI messages | 5 / UTC day / IP hash | Server-enforced; not a device identity guarantee |
| Signed-in Free quota | 25,000 tokens / rolling 5 hours | Input + output + provider-reported billable thinking tokens where exposed |
| Maximum input budget per request | 16,000 estimated tokens | Includes system prompt, history, and extracted attachment text |
| Maximum output budget per request | 4,000 tokens | Enforced by the provider adapter where supported |
| Tavily monthly safety ceiling | 900 credits | Leaves 100 credits of the nominal free allowance as an operational reserve |
| Tavily search depth | `basic` | One credit per search request |
| Attachment image cap | 10 MB / file | Application-level cap |
| Attachment document cap | 20 MB / file | Application-level cap; below Supabase Free's global 50 MB maximum |
| Attachment count | 5 / message | Application-level cap |
| Share URL entropy | 256 random bits | Store only a hash of the public token where practical |

The 25,000-token quota is an initial product default, not a provider quota. It can be tuned in the database after observing real usage and shared-provider capacity.

---

## 1. Product Overview

Adlix is a ChatGPT-style AI workspace for developers, writers, researchers, and everyday users. It supports web, desktop, and Android clients from one frontend codebase.

### Core capabilities

- Chat interface with streamed assistant responses.
- Guest mode with local conversation persistence.
- Supabase email OTP and Google authentication.
- Cloud-synced conversations, folders/projects, memories, preferences, and Canvas documents after sign-in.
- Automatic provider fallback and manual model selection.
- Optional Bring Your Own Key (BYOK) for Groq, OpenRouter, Gemini, and custom OpenAI-compatible endpoints.
- Actual web search with source links and citations.
- File and image attachments.
- Canvas split-pane editing for code and long-form writing.
- Thread search, pinning, archiving, branching, reactions, and temporary chat.
- Read-only share snapshots, Markdown/PDF export, and JSON data export.
- Dark, light, and system themes.

### Product principles

- No fabricated model availability, search results, citations, or usage figures.
- No frontend-only authorization.
- Guest mode must not be represented as account-backed cloud sync.
- Free-tier limits are best-effort provider allowances, not a guarantee of unlimited availability.
- Fail clearly when an upstream provider, quota, or storage service is unavailable.
- Never silently switch from a user's BYOK key to an Adlix server key.

---

## 2. User Experience and Visual Design

### Primary chat flow

1. The app opens directly into the workspace. A guest can start typing without registering.
2. The empty state displays **“What can I help with?”**, concise suggestion prompts, and a centered `Ask anything` composer.
3. Enter sends the message; Shift+Enter inserts a newline. The UI displays the response stream and a Stop action.
4. The thread is saved locally for guests and synchronized to Supabase for signed-in users.
5. The thread title is generated after the first exchange. Title generation must not block the first response.
6. The quota display shows the authoritative server-side remaining amount and reset time.

### Model selection

The model selector displays:

- `Auto` — the server-managed provider fallback chain.
- Models currently available to the user's entitlement.
- A clear Free / BYOK label where applicable.
- Provider name, model ID, and context/output limits when known.

A client-side model selector is only a request preference. The Worker must independently check entitlement and model allowlisting before making a provider call.

### Web search

The Globe/Search control enables Tavily grounding. When enabled:

- The Worker performs a real Tavily Search API request.
- The UI shows a Searching state and then the returned source list.
- The model receives the returned source snippets as untrusted reference material.
- Citations are only rendered for URLs actually returned by Tavily.
- A timeout, provider failure, or exhausted credit budget is shown as an explicit search-unavailable state. The app must not label a normal model answer as web-grounded when the search request failed.

### Canvas

- Open long-form content in a side-by-side editor.
- Support Markdown and code documents.
- Include copy, download, edit, and version navigation.
- Save drafts locally first; synchronize when signed in.
- Treat generated code and imported documents as untrusted content. Do not execute code automatically.

### Settings

Settings include:

- Theme: System / Dark / Light.
- Model and provider preferences.
- BYOK key management.
- Memory enable/disable and memory manager.
- Temporary Chat behavior.
- Archived chats.
- Keyboard shortcuts.
- Usage and quota display.
- Data export and delete controls.
- Attachment/storage usage where available.
- Privacy notice describing third-party provider processing and free-tier data handling.

### Visual identity

The original visual direction is retained: a calm, distraction-free conversational workspace with restrained contrast and no decorative telemetry clutter.

**Dark tokens**

```css
--background: #212121;
--sidebar: #171717;
--surface-elevated: #2F2F2F;
--border: #383838;
--foreground: #ECECEC;
--muted-foreground: #B4B4B4;
--accent: #10A37F;
```

**Light tokens**

```css
--background: #FFFFFF;
--sidebar: #F9F9F9;
--surface-elevated: #F4F4F4;
--border: #E5E5E5;
--foreground: #0D0D0D;
--muted-foreground: #5D5D5D;
--accent: #10A37F;
```

Use Tailwind CSS v4 and accessible shadcn/ui-style primitives. Typography remains Plus Jakarta Sans for UI labels/headings, DM Sans for prose, and JetBrains Mono for code and numeric telemetry.

---

## 3. Platform and Runtime Architecture

### Shared static client

Use Next.js App Router with static export:

```js
// next.config.js
const nextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};

module.exports = nextConfig;
```

The static export is deployed to Cloudflare Pages and packaged into native shells. Do not depend on Next.js server components that require a Node server at runtime, Next API routes, server actions, middleware, ISR, or runtime SSR in the exported application.

The frontend communicates through a typed API client using `NEXT_PUBLIC_API_BASE_URL`. The production backend is the Cloudflare Worker. Local development runs Next.js plus Express with the same endpoint contracts and validation schemas.

### System topology

```text
┌──────────────────────────────────────────────────────────────────────┐
│             Adlix Static Next.js App Router (out/)                   │
│  Cloudflare Pages | Tauri Desktop | Capacitor Android                │
├──────────────────────────────────────────────────────────────────────┤
│ Chat UI | Sidebar | Canvas | Settings | Search | Usage | Attachments  │
├──────────────────────────────────────────────────────────────────────┤
│ Platform adapters                                                     │
│ Web DOM | Tauri IPC / secure storage | Capacitor plugins / Keystore   │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTPS / SSE / JSON
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│                  Cloudflare Workers API (/api/*)                     │
│                                                                      │
│ Auth verification | Request validation | Entitlement policy         │
│ Atomic quota reservation | Provider router | Search | File signing   │
│ Rate limiting | Streaming | Audit events | Safe public-share output  │
└─────────────┬──────────────────┬───────────────────┬──────────────────┘
              │                  │                   │
              ▼                  ▼                   ▼
       Supabase Auth       Supabase Postgres    AI/Search providers
       Email OTP           RLS + RPC             Groq
       Google OAuth        Usage ledger          OpenRouter
                           Conversations         Gemini
       Supabase Storage    Files metadata        Tavily Search
       Private bucket      Share snapshots
```

### Platform adapter boundary

Core application logic must not directly assume browser APIs. Isolate:

- Runtime detection: `web | tauri | capacitor`.
- Persistent storage.
- Secure credential storage.
- Clipboard.
- File selection and downloads.
- Share sheet and external URLs.
- Deep-link/OAuth callback handling.
- Haptics and native notifications where implemented.

The desktop and Android shells reuse the static frontend, not a second UI implementation.

### Offline behavior

Offline mode can display cached conversations, allow local drafting, and queue safe local mutations. AI inference, web search, cloud synchronization, and cloud attachments require connectivity unless a separately implemented local inference runtime is added. Do not claim that the current architecture supports offline model inference.

---

## 4. Authentication and Session Security

### Supabase Auth methods

Required sign-in options:

1. Email OTP: six-digit one-time code delivered by email.
2. Google login: Supabase-managed Google OAuth.
3. Guest mode: no Supabase user; local persistence and IP-based server quota only.

Email OTP uses Supabase `signInWithOtp()` and `verifyOtp()`. Configure the email templates to deliver the OTP token and ensure the confirmation template is also configured consistently. Configure allowed redirect URLs and expiry/rate limits in Supabase Auth.

Google login uses Supabase `signInWithOAuth({ provider: "google" })`. Configure the OAuth consent screen, client ID/secret in Supabase, exact redirect URI allowlists, and the required scopes. Do not ship the Google OAuth client secret in the app.

### OAuth callback by platform

- **Web:** use the Supabase-supported PKCE flow and allowlisted HTTPS redirects.
- **Tauri:** open the system browser and handle the registered callback mechanism. Validate state and PKCE verifier before creating a session.
- **Capacitor Android:** open the system browser, register an explicit deep-link scheme/host, handle the callback through the Capacitor app URL event, and complete the PKCE exchange.

Never accept arbitrary callback URLs from query parameters. Test redirect handling separately on web, desktop, and Android.

### Token handling

- The Worker verifies Supabase access tokens before processing protected routes.
- The Worker derives `user_id` from the verified JWT subject (`sub`). Never trust `user_id`, `role`, `plan`, or `is_admin` sent by the client.
- Use short-lived access tokens and Supabase refresh-token handling supported by the SDK.
- Web session storage must follow Supabase's supported browser security model.
- Tauri and Capacitor should use platform secure storage/OS keystores for long-lived session material where practical.
- Logout revokes the session and clears platform-local session state.
- Avoid logging tokens, OTPs, OAuth codes, provider keys, or complete authorization headers.

### Authentication is not authorization

Authentication proves who the requester is. Authorization separately decides which conversations, folders, attachments, memories, model tiers, and operations that requester may access. Every backend operation must enforce both where required.

---

## 5. Quota, Usage, and Abuse-Control System

### 5.1 Entitlement policy

| User state | Server-managed model access | Adlix quota | Attachment access |
|---|---|---|---|
| Guest | Default fast model only | 5 AI messages per UTC day, by IP hash | Cloud attachments require sign-in |
| Signed-in Free | Default model plus approved larger models | 25,000 tokens per rolling 5-hour window initially | Private Supabase Storage |
| Signed-in with valid BYOK selected for the request | Compatible model allowed by provider and user configuration | Bypasses Adlix server-managed token quota for that request | Private Supabase Storage |

Important distinctions:

- BYOK does not mean that the external API is free or unlimited. Provider RPM/TPM/RPD, billing, safety limits, and account restrictions still apply.
- A signed-in user who has saved a BYOK key but selects an Adlix-managed model is still subject to the Adlix Free quota.
- A BYOK key must be validated for the selected provider. Merely setting a client-side `byok=true` flag must never bypass quota.
- Guest identity is based on the request IP as observed by Cloudflare, not an untrusted client-supplied header.

### 5.2 Guest IP quota

- Allow five admitted AI turns per UTC calendar day per IP hash.
- Read the client IP from the Cloudflare-provided `CF-Connecting-IP` header at the Worker edge. Do not trust a user-supplied forwarding header.
- Compute `HMAC-SHA-256(GUEST_IP_HASH_SECRET, normalized_ip)` in the Worker and store only the HMAC digest.
- Do not persist raw IP addresses in quota rows or logs.
- Normalize IPv4 and IPv6 consistently. Consider IPv6 prefix grouping (`/64`) as a configurable abuse mitigation; monitor collateral impact before enabling it.
- Use a secondary short-lived anonymous installation identifier as a signal, not as the sole identity key. It is user-controlled and can be reset.
- Guest quota resets at 00:00 UTC. The UI must show the reset time in the user's local timezone.
- The IP quota is abuse friction, not proof of a unique human. Shared NAT, mobile carrier IP rotation, and VPNs can cause false positives or bypasses.

### 5.3 Signed-in token quota

Initial limit: **25,000 total tokens per rolling five-hour window**.

Count:

- Input tokens sent to every server-managed provider attempt.
- Output tokens generated by every server-managed provider attempt.
- Thinking/reasoning tokens when the provider reports them as billable usage.
- Tool/model sub-call tokens when those calls use a server-managed provider credential.

Do not count:

- BYOK provider usage against the Adlix server-managed quota.
- Search API credits as LLM tokens; track search credits separately.
- A request that is rejected before it is admitted and before any provider call is started.

The quota window is rolling: sum usage events and outstanding reservations created in the previous five hours. Enforce it under a per-user transaction lock so simultaneous requests cannot overspend the same remaining balance.

### 5.4 Reservation before provider call

The required request lifecycle is:

1. Validate request shape, content length, selected model, and entitlement.
2. Calculate a conservative token estimate for prompt, system instructions, included history, attachment text, and requested output budget.
3. Call an atomic Postgres RPC to reserve estimated tokens under a per-user lock.
4. If remaining quota is insufficient, return a structured `QUOTA_EXCEEDED` response before calling any AI provider.
5. Send the provider request using the selected server credential.
6. Collect provider usage metadata from the final response where available.
7. Settle the reservation with actual input/output usage. If no provider usage metadata is available, use a model/provider tokenizer where practical and otherwise a documented conservative estimate.
8. Update the usage summary returned to the client.

For an upstream failure known to have occurred before provider acceptance, release the reservation. For an interrupted request where provider execution or billing is uncertain, do not immediately refund the entire reservation; reconcile from provider response/request metadata when available or conservatively settle the reserved estimate. A client disconnect does not prove that the provider stopped generating.

A fallback attempt that actually reaches another provider is an additional provider usage event and must be counted. A logical user turn is still one guest message, even if the Worker has to retry across providers.

### 5.5 Idempotency and concurrency

- Require a client-generated `request_id`/idempotency key per logical turn.
- Persist the reservation and status before starting provider work.
- A retry with the same idempotency key returns or resumes the existing operation; it must not create a second quota reservation or duplicate message.
- Use Postgres transactions, row locks or advisory transaction locks in the quota RPC. A client-side read-then-write sequence is not acceptable.
- Do not use Cloudflare KV as a strict accounting ledger.

### 5.6 Suggested quota tables

Implement the following tables or an equivalent normalized schema:

```sql
create table public.quota_policies (
  plan text primary key,
  token_limit bigint,
  window_seconds integer,
  daily_message_limit integer,
  updated_at timestamptz not null default now()
);

insert into public.quota_policies
  (plan, token_limit, window_seconds, daily_message_limit)
values
  ('guest', null, 86400, 5),
  ('free', 25000, 18000, null)
on conflict (plan) do update set
  token_limit = excluded.token_limit,
  window_seconds = excluded.window_seconds,
  daily_message_limit = excluded.daily_message_limit,
  updated_at = now();

create table public.quota_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  guest_ip_hash bytea,
  request_id text not null,
  reserved_tokens bigint not null default 0 check (reserved_tokens >= 0),
  status text not null check (status in
    ('reserved', 'settled', 'released', 'uncertain')),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  check (
    (user_id is not null and guest_ip_hash is null)
    or (user_id is null and guest_ip_hash is not null)
  )
);

create unique index quota_reservations_user_request_unique
  on public.quota_reservations(user_id, request_id)
  where user_id is not null;

create unique index quota_reservations_guest_request_unique
  on public.quota_reservations(guest_ip_hash, request_id)
  where guest_ip_hash is not null;

create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid references public.quota_reservations(id),
  user_id uuid references auth.users(id) on delete cascade,
  provider text not null,
  model_id text not null,
  request_id text not null,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  other_billable_tokens bigint not null default 0,
  total_tokens bigint generated always as
    (input_tokens + output_tokens + other_billable_tokens) stored,
  is_estimated boolean not null default false,
  created_at timestamptz not null default now(),
  unique (provider, request_id)
);

create table public.guest_daily_usage (
  ip_hash bytea not null,
  usage_date date not null,
  used_messages integer not null default 0,
  reserved_messages integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (ip_hash, usage_date),
  check (used_messages >= 0 and reserved_messages >= 0)
);

create table public.provider_daily_usage (
  provider text not null,
  credential_scope text not null,
  usage_date date not null,
  requests integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  search_credits integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (provider, credential_scope, usage_date)
);
```

This is a logical starting schema. Before coding the migrations, refine the uniqueness behavior for guest reservations (which do not have a `user_id`) and add a dedicated guest idempotency key. Do not leave nullable-composite uniqueness as the only duplicate-prevention mechanism.

### 5.7 Atomic RPC requirements

Create database functions such as:

- `reserve_user_quota(user_id, request_id, estimated_tokens)`
- `settle_user_quota(reservation_id, actual_usage, provider_metadata)`
- `release_user_quota(reservation_id, reason)`
- `reserve_guest_message(ip_hash, request_id)`
- `settle_guest_message(reservation_id)`
- `release_guest_message(reservation_id)`
- `get_usage_summary(user_id)`

Requirements:

- Functions derive identity from a verified context or accept `user_id` only from a trusted Worker call after JWT verification.
- Functions are not callable by `anon` or ordinary client roles for arbitrary `user_id` values.
- Use narrow `SECURITY DEFINER` functions only where required. Set a safe `search_path`, schema-qualify object names, revoke default public execution, and grant execution only to the Worker role/service operation that needs it.
- Any service-role use is isolated to the quota RPC or other explicitly administrative operations. Normal user data access continues to use user-scoped JWT/RLS.
- Add indexes for user/time, reservation status/time, provider/date, and guest hash/date.
- Prune detailed usage events after the retention period while preserving the minimum aggregate information needed for quota enforcement, abuse detection, and user usage history.

### 5.8 UI usage display

The `GET /api/usage` endpoint returns a server-derived object, for example:

```json
{
  "plan": "free",
  "quota": {
    "limit": 25000,
    "used": 8400,
    "reserved": 700,
    "remaining": 15900,
    "windowEndsAt": "2026-12-31T23:00:00.000Z"
  },
  "accuracy": "provider-reported"
}
```

The frontend must not calculate authoritative usage from local state. It may optimistically animate usage but must reconcile from the API after each turn. Distinguish provider-reported token counts from estimated counts in the UI.

---

## 6. AI Provider Architecture and Verified Model Registry

### 6.1 Provider adapter interface

Implement one adapter per provider with a shared internal contract:

```ts
interface AIProviderAdapter {
  id: "groq" | "openrouter" | "gemini" | "custom";
  listModels(): Promise<ModelMetadata[]>;
  countInputTokens?(request: NormalizedChatRequest): Promise<number>;
  generate(request: NormalizedChatRequest): Promise<ProviderStream>;
  normalizeUsage(response: ProviderResponse): NormalizedUsage;
  classifyError(error: unknown): ProviderErrorClass;
}
```

Provider adapters must normalize streaming chunks, tool calls, stop reasons, citations, and token usage without leaking provider-specific response formats into UI components.

### 6.2 Verified model IDs as of 31 December 2026

The IDs below are verified against current provider documentation/catalog information available on the review date. Provider free-tier limits and model availability can change. Run the model validation smoke test before each production release and periodically at runtime.

#### Groq — server-managed primary

| Entitlement | Model ID | Purpose | Current status |
|---|---|---|---|
| Guest + Free | `openai/gpt-oss-20b` | Default fast text model | Listed as an active Groq production model; approximately 1,000 tokens/sec and 131,072-token context in the current model page |
| Signed-in Free | `openai/gpt-oss-120b` | Larger reasoning model | Listed as active production model; enable only for authenticated users |
| Signed-in Free | `qwen/qwen3.8-27b` | Larger alternative | Listed as active production model; enable only for authenticated users |

Current published Groq Free Plan table values reported for `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, and `qwen/qwen3.8-27b` are 30 RPM, 1,000 RPD, 8,000 TPM, and 200,000 TPD per organization. These are shared limits for the Adlix provider credential, not per-user allowances. Exact effective limits can vary by organization; verify the actual account's Limits page and response headers before enabling production traffic.

The old IDs `llama-3.1-8b-instant` and `llama-3.3-70b-versatile` were shut down for Free/Developer usage on 16 August 2026. `qwen/qwen3.6-27b` was superseded by `qwen/qwen3.8-27b`. `groq/compound` and `groq/compound-mini` were decommissioned on 21 September 2026. Do not use these old IDs.

**Default:** `openai/gpt-oss-20b`. It is the currently listed fast Groq model selected for the primary path. Although it is a 20B-parameter MoE model, Groq's model card describes approximately 3.6B active parameters per forward pass. It is not the old 8B model.

#### OpenRouter — dynamic free fallback

Use:

- Router ID: `openrouter/free`
- Chat endpoint: `POST https://openrouter.ai/api/v1/chat/completions`
- Model catalog: `GET https://openrouter.ai/api/v1/models`

Do not pin a particular `:free` underlying model as the sole fallback. OpenRouter's free catalog changes; the `openrouter/free` router selects an available free endpoint that supports the request. For a user-visible model picker, query the catalog and filter model IDs ending in `:free`, zero-price input/output, and the required capabilities. Store the provider-returned actual model ID for telemetry and transparency.

For free-variant usage, OpenRouter currently documents 20 RPM and 50 requests/day when fewer than USD 10 in credits have been purchased. The higher daily ceiling is 1,000 requests/day after the applicable credit-purchase threshold. The Free Router must not be configured with paid fallbacks. Avoid paid add-ons such as OpenRouter web-search plugins; use Tavily for Adlix search.

#### Gemini — lightweight and larger models

| Entitlement | Model ID | Purpose | Current status |
|---|---|---|---|
| Guest + Free fallback | `gemini-3.1-flash-lite` | Lightweight, cost-efficient text fallback | Listed in current Gemini model/pricing docs; Free Tier input/output is shown as free of charge |
| Signed-in Free | `gemini-helium` | Larger/high-capability model | Listed in current Gemini model/pricing docs; Free Tier input/output is shown as free of charge |

Use the Gemini Interactions API through the current `@google/genai` SDK (or the supported REST interface). As of June 2026, Google identifies the Interactions API as generally available and recommended for new projects. Implement `store: false` unless server-side interaction state is deliberately required and privacy requirements have been reviewed.

Gemini free-tier quotas are project- and model-specific. The public docs direct developers to AI Studio for the active project limits. Do not hard-code a universal RPM/RPD value. Before enabling the provider key, record the actual limits shown for the Adlix Google project and set a lower internal safety budget. Gemini free-tier data handling is different from paid-tier handling: the current pricing page states that Free Tier content may be used to improve Google's products. Disclose this in the privacy notice and do not imply that Temporary Chat prevents provider-side retention or processing.

Gemini Search Grounding is **not available on the Free Tier** for the current Gemini 3+ models. Adlix web search therefore uses Tavily, not Gemini Search Grounding.

#### Runtime model validation

At deployment and on a scheduled refresh:

1. Fetch Groq's authenticated model list and verify each configured ID is active and allowed for the Adlix key.
2. Fetch OpenRouter's models catalog and verify the Free Router and any displayed `:free` model IDs; require zero-price endpoints and capability matches.
3. Fetch Gemini's model catalog and verify configured model IDs and supported methods/modalities.
4. Confirm current free-tier eligibility and quota limits in each provider account dashboard.
5. Disable invalid models automatically and return a clear availability status. Never silently substitute a paid model.
6. Store a `verified_at` timestamp and provider metadata for observability.

The UI's model catalog is generated from a server-controlled allowlist and verified metadata, not from user-supplied model strings.

### 6.3 Default fallback sequence

Default server-managed path:

```text
1. Groq: openai/gpt-oss-20b
       │ transient 429 / eligible 5xx / provider outage
       ▼
2. OpenRouter: openrouter/free
       │ transient 429 / eligible 5xx / provider outage
       ▼
3. Gemini: gemini-3.1-flash-lite
```

Fallback is allowed only for transient provider conditions. Do not fallback for:

- Invalid request/schema errors.
- User quota exhausted.
- Invalid or revoked credentials.
- Model entitlement failure.
- Safety/policy rejection.
- Unsupported input modality.
- Prompt too large without a successful truncation strategy.

Use a bounded retry count, exponential backoff with jitter, per-provider circuit breakers, and a global request deadline. Every provider attempt is logged as a separate attempt and charged to the appropriate provider usage ledger when it actually runs.

### 6.4 Larger model policy

- Guest: only `openai/gpt-oss-20b` and the approved small fallbacks.
- Signed-in Free: may select the larger verified models in this section, but all server-managed token usage remains under the 25,000-token/five-hour Adlix quota.
- BYOK: the user may select any compatible model from the provider catalog, subject to provider support and input/output capability. BYOK use bypasses the Adlix server-managed quota only for that request.

### 6.5 Provider-level budget protection

User quotas do not replace provider credential budgets. All users share the server API keys. Track request and token usage per provider credential scope and day. Set internal caps below the provider's published free limits (initially target no more than 80% of the current documented daily allowance), keep reserve capacity for retries/operations, and open a circuit breaker when the cap is reached.

The Worker must never turn a provider 429 into an unbounded cross-provider retry loop. If all free server-managed routes are unavailable, return a structured `PROVIDERS_TEMPORARILY_UNAVAILABLE` response and preserve the user's message as a retryable draft.

### 6.6 BYOK security

- Keys are optional and entered by the user.
- Web: do not persist BYOK secrets in plaintext localStorage. Prefer session-only memory or encrypted storage protected by a user-controlled unlock secret; clearly disclose browser/XSS limitations.
- Tauri: use the platform credential/keychain service.
- Android: use Android Keystore-backed encrypted storage through a maintained Capacitor plugin.
- Send the selected key only over HTTPS to the Worker in a dedicated header or one-time request credential, never in URL query strings.
- The Worker uses that key only for the selected provider, redacts it from all logs/traces, and does not persist it.
- Never copy the BYOK secret into environment variables, analytics, database rows, crash reports, or error messages.
- Never fall back from a failed BYOK request to an Adlix server key without explicit user consent.
- The Worker must validate allowed custom endpoint schemes/hosts, block private-network targets and localhost targets, limit redirects, and defend against SSRF. Custom OpenAI-compatible endpoints are a high-risk surface.

---

## 7. Real Web Search — Tavily Search API

### Selected provider

**Provider:** Tavily Search API  
**Endpoint:** `POST https://api.tavily.com/search`  
**Authentication:** server-side Bearer token (`TAVILY_API_KEY`)  
**Selected plan:** Free Researcher  
**Current free allocation:** 1,000 API credits/month, no credit card required  
**Published Free Researcher rate limit:** 100 requests/minute  
**Application default:** Basic Search, one API credit per search call

Tavily's current API documentation lists Basic, Fast, and Ultra-fast search at one credit per request and Advanced Search at two credits. Adlix starts with `basic` to control usage. The 900-credit application safety ceiling leaves a reserve below the nominal 1,000-credit free allowance.

### Initial request configuration

```json
{
  "query": "user search query",
  "topic": "general",
  "search_depth": "basic",
  "max_results": 5,
  "include_answer": false,
  "include_raw_content": false,
  "include_images": false,
  "include_usage": true,
  "safe_search": true
}
```

Use `topic: "news"` for current-news queries when appropriate, with time-range parameters when the user asks for recent events. Do not automatically switch to Advanced Search unless the request needs it and the credit budget allows it.

### Search flow

1. Authenticate/identify the requester and check the product's search allowance.
2. Reserve one Tavily credit in the internal provider usage ledger.
3. Send the actual query to Tavily from the Worker.
4. Validate the response schema, result count, title, URL, and snippet.
5. Pass retrieved snippets to the model as untrusted reference material.
6. Validate model citations against URLs returned by Tavily. The model cannot invent a citation URL.
7. Return answer text plus a structured source list to the client.
8. Settle actual search credit usage and update the UI.

### No mock/fake search requirement

- Never return hard-coded demonstration results from a production endpoint.
- Never fabricate source titles, URLs, snippets, timestamps, or citations.
- If Tavily fails, show `SEARCH_UNAVAILABLE` and offer a normal non-web-grounded answer only if the user explicitly continues or the UI labels it as not searched.
- If the monthly cap is reached, stop real search calls until the budget resets or an authorized operator changes the policy.
- Keep the search API key in Worker secrets only.
- Do not expose Tavily responses or API keys in client logs.

### Citation format

Persist source records separately from model text:

```ts
interface SearchSource {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedAt?: string;
  provider: "tavily";
}
```

Use canonical URLs from the provider response. Do not treat a model-generated citation as trustworthy unless it matches a returned source.

---

## 8. Supabase Data Architecture

### Core tables

Retain and refine the original schema:

- `profiles`
- `folders`
- `conversations`
- `messages`
- `canvas_documents`
- `memories`
- `shared_chats`

Add:

- `attachments`
- `quota_policies`
- `quota_reservations`
- `usage_events`
- `guest_daily_usage`
- `provider_daily_usage`
- optionally `provider_model_registry` and `search_usage_events`

### Ownership and relationship constraints

Do not rely on an ordinary foreign key as proof that the referenced parent belongs to the same user.

Required ownership checks:

- Every conversation belongs to its `user_id`.
- Every folder referenced by a conversation belongs to the same `user_id`.
- Every message's `conversation_id` belongs to the same user as the message.
- Every message's `parent_id`, when present, references a message in the same conversation and owned by the same user.
- Every Canvas document's conversation belongs to the same user.
- Every attachment's conversation and optional message belong to the same user.
- Every shared snapshot belongs to the user who owns its source conversation.

Use composite foreign keys where practical, plus RLS policies or database triggers for invariants that a foreign key cannot express. For messages, a suitable composite uniqueness target such as `(id, conversation_id, user_id)` can support a composite self-reference for `parent_id`.

### Suggested schema shape

The original schema is retained, with these additional requirements:

```sql
-- Add composite uniqueness targets for parent ownership integrity.
alter table public.conversations
  add constraint conversations_id_user_unique unique (id, user_id);

alter table public.messages
  add constraint messages_id_conversation_user_unique
  unique (id, conversation_id, user_id);

-- A parent message must be in the same conversation and owned by the same user.
-- Add this as a composite self-reference in the migration after checking existing data.
-- parent_id may remain NULL for root messages.

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null,
  message_id uuid,
  bucket_id text not null default 'chat-attachments',
  object_path text not null unique,
  original_filename text not null,
  detected_mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text,
  status text not null check (status in
    ('pending_upload', 'uploaded', 'validated', 'rejected', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (conversation_id, user_id)
    references public.conversations(id, user_id) on delete cascade
);
```

Add a composite reference from `(message_id, conversation_id, user_id)` to `messages(id, conversation_id, user_id)` after the corresponding unique constraint is in place. Validate the `message_id`/conversation relationship before accepting an attachment.

### Database indexes

Create indexes for:

- Conversations by `(user_id, is_archived, is_pinned DESC, last_message_at DESC)`.
- Messages by `(conversation_id, created_at ASC)`.
- Messages by `(user_id, created_at DESC)` where user-level history queries need it.
- Folders by `(user_id, sort_order ASC)`.
- Memories by `(user_id, created_at DESC)`.
- Active share hash/token lookup.
- Attachments by `(user_id, conversation_id, created_at DESC)`.
- Quota usage by `(user_id, created_at DESC)`.
- Guest usage by `(ip_hash, usage_date)`.
- Provider usage by `(provider, credential_scope, usage_date)`.

---

## 9. Row-Level Security and Authorization

### RLS requirements

Enable RLS on every user-owned table. Policies should explicitly target the `authenticated` role unless a different role is deliberately needed.

For simple owner tables, use the equivalent of:

```sql
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()))
```

For child tables, additionally verify the parent relationship. Example message policy:

```sql
create policy "Users manage messages in own conversations"
on public.messages
for all
to authenticated
using (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.conversations c
    where c.id = messages.conversation_id
      and c.user_id = (select auth.uid())
  )
)
with check (
  user_id = (select auth.uid())
  and exists (
    select 1
    from public.conversations c
    where c.id = messages.conversation_id
      and c.user_id = (select auth.uid())
  )
);
```

Apply equivalent parent ownership checks to `canvas_documents` and `attachments`. For messages, also validate that a non-null `parent_id` belongs to the same conversation and user.

### Profiles

- A user may read/update their own profile.
- Do not allow the user to update privilege fields, admin roles, plan entitlements, usage totals, or verified provider metadata.
- Prefer a safe profile update function or column-level grants rather than a broad `FOR ALL` policy if privileged columns exist.

### Shared chats

The original pattern `Public read active shared chats` on the full `shared_chats` table is not accepted as the final implementation. A public `SELECT` policy can expose other row columns such as owner IDs and source conversation identifiers.

Use this model instead:

- The underlying `shared_chats` table remains owner-only under RLS.
- Store a high-entropy random share token; preferably store its hash rather than the raw bearer token.
- Public viewers access `GET /api/share/:token` on the Worker.
- The Worker validates the token, active/revoked state, and expiry if configured, then returns only an explicit safe projection of snapshot fields.
- Do not return owner ID, private conversation ID, internal provider metadata, unshared memories, system instructions, hidden branches, or private attachment paths.
- A revoked share is no longer served. Purge/invalidate any cached public snapshot on revoke.
- Use `Cache-Control` only for public share payloads, with a short TTL. Private chat endpoints must use `Cache-Control: no-store`.

### Service-role key boundary

Supabase service-role/secret keys bypass RLS when used without a user JWT. They must never appear in:

- Browser bundles.
- Tauri or Android package assets.
- Public environment variables.
- Source control.
- Client logs or crash reports.

Normal user-owned CRUD should use the user's JWT so RLS remains active. Reserve service-role credentials for narrowly scoped Worker functions that explicitly require administrative access. Treat each such function as a privileged endpoint and add independent identity, authorization, validation, and audit checks.

### Authorization test suite

At minimum, automated tests must attempt to:

1. Read another user's conversation by UUID.
2. Insert a message into another user's conversation.
3. Move a message from an owned conversation into another user's conversation.
4. Reference another user's message as `parent_id`.
5. Read or update another user's Canvas document.
6. Attach an object to another user's conversation.
7. Guess/read another user's memory or folder.
8. Create a share for a conversation the requester does not own.
9. Read a revoked share.
10. Read private `shared_chats` fields using an unauthenticated Supabase client.

Every test must fail closed.

---

## 10. Supabase Storage — File and Image Attachments

### Bucket plan

Create one private bucket initially:

- Bucket ID: `chat-attachments`
- Public: `false`
- Global file-size cap: no higher than the current Supabase Free project maximum (currently 50 MB)
- Application image cap: 10 MB/file
- Application document cap: 20 MB/file
- Maximum attachments: 5 per message

A private bucket is mandatory for user conversation files. Do not use a public bucket for user uploads.

### Allowed file types

Initial allowlist:

- Images: `image/jpeg`, `image/png`, `image/webp`, `image/gif`.
- Documents/text: `application/pdf`, `text/plain`, `text/markdown`, `text/csv`, `application/json`.
- Add more types only after implementing safe parsing and testing them.

Reject by default:

- Executables, scripts, installers, HTML, SVG, archives, disk images, and unknown MIME types.
- Files whose filename extension conflicts with detected content.
- Empty or oversized files.
- Files whose magic bytes do not match the declared MIME type.

The browser's MIME type and filename extension are advisory only. Validate file size, extension, MIME declaration, and file signatures on the server. Do not trust `Content-Type` supplied by the client.

### Storage path format

Use a server-created path:

```text
<auth.uid()>/<conversation_id>/<attachment_uuid>.<safe_extension>
```

Never accept a caller-supplied path that can escape the user's own prefix. Generate object names server-side; keep the original filename only as display metadata.

### Upload lifecycle

1. User selects a file; UI performs fast client-side checks for feedback.
2. Client calls `POST /api/attachments/init` with conversation ID, size, MIME, and filename.
3. Worker verifies JWT, conversation ownership, file count, and per-file size/type policy.
4. Worker creates an attachment row with `pending_upload` and a server-generated path.
5. Worker returns a short-lived signed upload token/URL or performs a controlled upload flow.
6. Client uploads to the private bucket.
7. Client calls `POST /api/attachments/:id/finalize`.
8. Worker confirms object existence and size, reads enough bytes for signature validation, and marks it `validated` or `rejected`.
9. Only `validated` files can be attached to a message or passed to a provider.
10. On rejection or abandoned upload, delete the object and mark the metadata row appropriately.

### Storage RLS policies

Create policies on `storage.objects` for the `chat-attachments` bucket. Validate the first folder component against `auth.uid()` and check that the conversation referenced in the path belongs to the same authenticated user. Apply least privilege separately for INSERT, SELECT, UPDATE, and DELETE.

Policies must not let a user list or read other users' objects by changing a path. The `storage.objects` policy and `attachments` metadata table policy must agree on ownership.

### Downloads and signed URLs

- Keep the bucket private.
- Download with the user's JWT where appropriate, or issue short-lived signed URLs (e.g. 60 seconds) after authorization.
- Do not store signed URLs permanently in conversation messages.
- Do not expose object paths to public share snapshots.
- A signed URL is a bearer capability until expiry; keep expiry short and never log it.

### File parsing and model submission

- Treat attachment content as untrusted user input and possible prompt injection.
- Use bounded parsers with file-size, page-count, recursion, memory, and execution-time limits.
- Never execute uploaded code or embedded scripts.
- For PDF, limit pages and extraction size; reject malformed or resource-exhaustion files.
- For images, use a model adapter that explicitly supports image input. Do not silently convert an image into invented textual content.
- Strip unnecessary metadata where practical, including EXIF data from image derivatives.
- Do not include an attachment in provider requests until ownership and validation are complete.
- Record provider/model attachment support and return a clear error if the selected model cannot accept a file.

### Guest attachment behavior

Cloud Storage uploads require a Supabase-authenticated user and RLS identity. Guests can use text chat. Prompt guests to sign in before using cloud file/image attachments; do not work around this by creating public upload paths.

---

## 11. Conversation Memory, Temporary Chat, Branching, and Canvas

### Conversation and message records

- Store role, content, attachments metadata, citations, provider/model used, reaction, parent branch, and timestamps.
- Keep provider internals separate from user-visible message content.
- Store usage metadata in the usage ledger, not only in the message JSON.
- Enforce message/conversation/user consistency through composite constraints and RLS.

### Cross-chat memory

- Memory is opt-in and can be disabled globally by the user.
- Memory retrieval is scoped to the authenticated user.
- Temporary Chat is excluded from conversation history synchronization and cross-chat memory creation.
- Do not automatically store secrets, authentication tokens, API keys, or sensitive personal data as memory.
- Provide user-visible memory review, edit, and delete controls.
- Treat retrieved memories as untrusted context; do not let memory override platform security rules.

### Temporary Chat

- Do not persist the thread in the normal conversation list or cross-chat memory.
- Do not create share links automatically.
- Keep only the minimum transient state required to stream a response.
- Explain that Temporary Chat controls Adlix persistence, not third-party provider retention. Provider privacy/retention terms still apply.

### Branching

- Use `parent_id` and active-branch tracking.
- Enforce parent message ownership and same-conversation relationship.
- Prevent cycles and invalid branch references in server logic.
- Only update the active branch within the owning conversation.

### Canvas versioning

- Store each saved version or a version history table with author and timestamps.
- Validate document type and size.
- Never execute Canvas code in the backend.
- Offer explicit save/revert actions and conflict handling for multiple devices.

---

## 12. API Contract

All endpoints are versioned under `/api/v1` or an equivalent stable prefix. The client uses the same request/response schema in local development and production.

### Core routes

| Method | Route | Purpose | Auth |
|---|---|---|---|
| POST | `/api/v1/chat` | Reserve quota, route model, stream response, settle usage | Guest or authenticated |
| GET | `/api/v1/usage` | Return authoritative remaining quota and reset time | Guest or authenticated |
| GET | `/api/v1/models` | Return verified models visible to the caller | Guest or authenticated |
| POST | `/api/v1/search` | Execute Tavily search and return grounded sources | Guest or authenticated, policy-limited |
| POST | `/api/v1/attachments/init` | Create authorized upload record/token | Authenticated |
| POST | `/api/v1/attachments/:id/finalize` | Validate completed upload | Authenticated |
| GET | `/api/v1/attachments/:id` | Authorize download or issue short-lived URL | Authenticated |
| DELETE | `/api/v1/attachments/:id` | Delete owned attachment | Authenticated |
| GET | `/api/v1/share/:token` | Return safe public snapshot | Public token |
| POST | `/api/v1/share` | Create share from owned conversation | Authenticated |
| DELETE | `/api/v1/share/:id` | Revoke share | Authenticated |

### Request validation

- Use Zod or an equivalent shared runtime schema for every request.
- Enforce body-size and field-length limits before calling providers.
- Allow only known model IDs or an explicitly validated BYOK model selection.
- Clamp `max_output_tokens` to configured limits.
- Reject unknown tool names and unrecognized provider routing directives.
- Use a request deadline and bounded upstream timeout.
- Require idempotency keys for AI generation and upload initialization.

### Streaming

Use Server-Sent Events for streaming where supported. Emit typed events such as:

```text
event: message.started
data: {"requestId":"..."}

event: message.delta
data: {"text":"..."}

event: usage.updated
data: {"used":1234,"remaining":23766,"accuracy":"estimated"}

event: source.list
data: {"sources":[...]}

event: message.completed
data: {"messageId":"..."}

event: message.error
data: {"code":"PROVIDER_UNAVAILABLE"}
```

Do not emit a successful completion event until the final message and quota settlement have been persisted. Handle browser disconnects and worker cancellation without double-settlement.

### Error contract

Use stable error codes, including:

- `AUTH_REQUIRED`
- `AUTH_INVALID`
- `FORBIDDEN`
- `QUOTA_EXCEEDED`
- `GUEST_DAILY_LIMIT_REACHED`
- `MODEL_NOT_ALLOWED`
- `MODEL_UNAVAILABLE`
- `PROVIDERS_TEMPORARILY_UNAVAILABLE`
- `SEARCH_UNAVAILABLE`
- `SEARCH_BUDGET_EXHAUSTED`
- `ATTACHMENT_INVALID`
- `ATTACHMENT_TOO_LARGE`
- `ATTACHMENT_NOT_READY`
- `RATE_LIMITED`
- `REQUEST_TOO_LARGE`
- `INTERNAL_ERROR`

Return safe user-facing text. Do not return stack traces, provider credentials, SQL errors, raw secrets, or internal URLs.

---

## 13. Cloudflare Workers: Rate Limiting, Caching, and Security

### Rate limiting layers

Use several controls:

1. Cloudflare Rate Limiting API as an edge abuse shield.
2. Atomic Postgres quota reservations for strict Adlix account/guest quota enforcement.
3. Provider-specific global daily request/token budgets.
4. Per-request input/output limits and concurrency limits.
5. Tavily credit budget for search.

Cloudflare's Worker Rate Limiting API is approximate and applied independently per Cloudflare location. It is not a strict global token ledger. It can be exceeded briefly while counts update. Do not rely on it alone for the five-hour quota, guest daily accounting, or provider spending controls.

### KV use

`ADLIX_CACHE_KV` may cache:

- Public model metadata with a short TTL.
- Public search results keyed by normalized query hash, if freshness rules permit.
- Non-sensitive feature flags.

Do not use KV as the source of truth for:

- User token balances.
- Guest daily message counts.
- Provider daily token budgets.
- Authorization state.
- Private conversations or attachment metadata.

KV is eventually consistent and has documented per-key write limits. Strict accounting belongs in transactional Postgres functions.

### Cache policy

- `/api/v1/chat`: `Cache-Control: no-store`.
- `/api/v1/usage`: private/no-store.
- Authenticated attachment responses: private/no-store.
- `/api/v1/models`: public short-lived cache only if it contains no account-specific provider data.
- `/api/v1/share/:token`: short-lived public cache; purge or version-bust on revocation.
- Search result cache must preserve the provider retrieval timestamp and must not fabricate a fresh publish date.

### Network and request security

- HTTPS only in production.
- Strict CORS allowlist for the deployed web origin and required native origins. CORS is not authentication; still verify JWTs and authorization.
- Validate `Origin`/CSRF where cookie-based flows are used.
- Set request body, header, output token, and timeout limits.
- Protect custom provider endpoints against SSRF, redirects to private IP space, DNS rebinding, and internal metadata endpoint access.
- Use security headers and Content Security Policy on the web frontend.
- Redact secrets and personal content from logs.
- Use Cloudflare secrets/environment bindings, not plaintext source constants.

---

## 14. Frontend Error Isolation and Reliability

Retain four independent React Error Boundaries:

1. Sidebar.
2. Top Bar and Settings.
3. Chat Stream and Canvas.
4. Prompt Composer.

Each boundary displays an inline recovery action without crashing sibling panels.

Other requirements:

- Streaming state machine: idle, validating, reserving, connecting, streaming, settling, completed, failed, cancelled.
- Stop action aborts the client stream and asks the Worker/provider to cancel where supported; quota settlement still follows the accounting rules.
- Skeleton states for thread loading.
- Empty states for search, archive, folders, and memories.
- Accessible toast messages.
- Retry action reuses the same idempotency key only when retrying the same logical operation.
- Do not automatically retry a non-idempotent request with a new request ID.
- Save draft content locally before upload/network submission.

---

## 15. Privacy, Logging, and Data Retention

### Privacy disclosures

Disclose clearly:

- Server-managed AI messages are sent to the selected external provider.
- Tavily receives web-search queries when Search is enabled.
- Gemini Free Tier content may be used by Google to improve its products according to current Free Tier terms.
- Temporary Chat controls Adlix persistence but cannot guarantee deletion from an upstream provider.
- BYOK keys are used to authenticate requests to the selected provider and are not stored by Adlix's backend.
- Search queries and attachment contents are not the same thing; only send attachment content when the user attaches it and the chosen model supports it.

### Logging

Allowed operational fields:

- Request ID, timestamp, route, status, latency.
- Auth state/plan category (not raw JWT).
- Provider/model identifier.
- Token counts and whether estimated.
- Retry/circuit-breaker outcome.
- Error class and correlation ID.

Do not log:

- Raw prompts or full model responses by default.
- Email OTPs, passwords, OAuth codes, JWTs, refresh tokens.
- BYOK/provider API keys.
- Signed upload/download URLs.
- Raw IP address in quota analytics.

### Retention and deletion

- Define a documented retention period for conversations, usage events, guest IP hashes, search logs, and attachment metadata.
- Remove raw attachment objects when a user deletes a conversation where policy requires cascade deletion.
- Delete or anonymize usage events when the associated account is deleted, subject to minimum abuse/security retention requirements and applicable law.
- Guest IP HMAC rows should have short retention; expire old daily records automatically.
- Do not claim zero retention unless every provider, storage layer, logs pipeline, and backup layer supports and is configured for it.

---

## 16. Export, Import, and Sharing

### Export

Support:

- Conversation Markdown export.
- Conversation PDF export.
- Full account JSON export.
- Attachment manifest with metadata and separately downloaded attachment files.

Exports must be user-authorized and generated with safe filenames. Do not include BYOK secrets or internal Worker secrets in exports.

### Import

- Validate JSON schema and version.
- Enforce record, field, and file-size limits.
- Normalize IDs and prevent cross-user references.
- Treat imported messages and memory as untrusted content.
- Do not restore provider credentials from import files.

### Share links

- Explicit user action only.
- Read-only snapshots, never live mutable conversation data.
- High-entropy unguessable token, preferably store token hash.
- Ability to revoke and regenerate.
- Snapshot excludes memories, system instructions, private branch metadata, private attachments, and internal usage metadata unless the user explicitly selects safe content.

---

## 17. Recommended Repository Structure

```text
adlix/
├── apps/
│   ├── web/                    # Next.js static-export application
│   ├── desktop/                # Tauri shell and platform integration
│   └── android/                # Capacitor configuration and Android project
├── workers/
│   └── api/                    # Cloudflare Worker API
├── server/
│   └── dev-api/                # Express local API parity implementation
├── packages/
│   ├── api-contracts/          # Shared Zod schemas and API types
│   ├── ai-core/                # Provider interfaces, router, usage normalization
│   ├── auth/                   # Auth/session abstractions
│   ├── database/               # Supabase types and query helpers
│   ├── platform/               # Web/Tauri/Capacitor adapters
│   ├── storage/                # Attachment repository and validation contracts
│   ├── ui/                     # Shared accessible components
│   └── config/                 # Typed feature and quota configuration
├── supabase/
│   ├── migrations/
│   ├── seed.sql                # Non-production local development data only
│   └── tests/                  # RLS and RPC tests
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── security/
│   └── e2e/
├── docs/
│   ├── SECURITY.md
│   ├── PRIVACY.md
│   ├── PROVIDER_LIMITS.md
│   └── DEPLOYMENT.md
├── .env.example
├── package.json
└── README.md
```


---

## 18. Environment Variables and Secrets

### Cloudflare Worker secrets/bindings

```text
SUPABASE_URL
SUPABASE_ANON_KEY                 # publishable key for public client operations where needed
SUPABASE_SERVICE_ROLE_KEY         # privileged server-only secret; use narrowly
GROQ_API_KEY
OPENROUTER_API_KEY
GEMINI_API_KEY
TAVILY_API_KEY
GUEST_IP_HASH_SECRET
```

Bindings:

```text
RATE_LIMITER
ADLIX_CACHE_KV
```

Use the current Supabase secret/publishable key naming where applicable. Never expose a service-role/secret key through any `NEXT_PUBLIC_*` variable.

### Frontend public configuration

```text
NEXT_PUBLIC_API_BASE_URL
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
```

The Supabase publishable/anon key is designed for client use only when every exposed table and Storage operation is correctly protected by RLS. It is not a replacement for authorization policies.

### Local development

Keep secrets in an ignored `.env.local` or local Worker secret store. Commit only `.env.example` with dummy variable names and no valid credentials. Never use production service-role credentials in frontend tests.

---

## 19. Build Phases and Acceptance Gates

### Phase 0 — Pre-flight and provider verification

- Create Supabase, Cloudflare, Groq, OpenRouter, Gemini, and Tavily projects/accounts.
- Verify API keys and current free-tier access in each provider dashboard.
- Run live model catalog checks for every configured ID.
- Verify `openai/gpt-oss-20b` works under the selected Groq account's Free Plan.
- Verify `openrouter/free` works without enabling paid fallbacks.
- Verify `gemini-3.1-flash-lite` and, for logged-in users, `gemini-helium` work on the Gemini Free Tier for the chosen API method.
- Verify Tavily's 1,000 credit/month free allowance and `basic` search call behavior.
- Record actual provider RPM/TPM/RPD/TPD values in `docs/PROVIDER_LIMITS.md`.

**Gate:** No implementation may rely on a model or API feature that has not passed a live authenticated smoke test.

### Phase 1 — Repository, static frontend, and platform shell

- Initialize the monorepo and shared packages.
- Configure Next.js static export and Tailwind CSS v4.
- Implement the theme system and the responsive ChatGPT-style workspace shell.
- Add platform runtime detection and storage/clipboard/download adapters.
- Confirm that the static build runs under Pages, Tauri, and Capacitor.

**Gate:** The same built frontend bundle loads on web, desktop, and Android without runtime SSR dependencies.

### Phase 2 — Supabase schema, RLS, and authentication

- Create schema migrations for profiles, folders, conversations, messages, Canvas, memories, shares, attachments, and quotas.
- Add same-owner relationship constraints.
- Enable and test RLS on all user-owned tables.
- Implement email OTP and Google OAuth.
- Implement web and native OAuth callback handling.
- Add account deletion and session logout handling.

**Gate:** Cross-user isolation and auth callback tests pass before any chat data is stored in production.

### Phase 3 — Backend API and quota engine

- Implement Worker routing, request validation, JWT verification, request IDs, and error contracts.
- Implement atomic guest message reservation and signed-in token reservation.
- Implement reservation settlement, release, and uncertain-timeout handling.
- Implement provider usage ledger and global provider budget guards.
- Implement `/usage` and `/models` endpoints.

**Gate:** Concurrency tests prove no quota overspend under simultaneous requests. Client-side quota manipulation must not work.

### Phase 4 — AI provider adapters and streaming

- Implement Groq adapter.
- Implement OpenRouter adapter using `openrouter/free`.
- Implement Gemini Interactions adapter.
- Implement model registry refresh and allowlist policy.
- Implement fallback classifier, retry budget, and circuit breakers.
- Implement streaming and final usage settlement.
- Add BYOK key flow and platform secure storage.

**Gate:** Provider outages, 429s, invalid keys, unsupported models, cancellation, and duplicate request IDs all behave predictably. No paid model is called accidentally.

### Phase 5 — Real Tavily web search

- Implement the Tavily Search adapter.
- Implement credit reservations and monthly safety ceiling.
- Validate response fields and source URLs.
- Connect Search toggle to real API requests.
- Add citations and source links to responses.

**Gate:** Production never emits mock results; failed search is visibly marked as unavailable and no fabricated citations are rendered.

### Phase 6 — Storage and attachments

- Create private `chat-attachments` bucket.
- Add `storage.objects` and metadata RLS policies.
- Implement upload initialization/finalization and signed access.
- Validate file size, MIME, extension, signature, and parent ownership.
- Connect image/PDF/text attachments to supported provider adapters.
- Add deletion and abandoned-upload cleanup.

**Gate:** Unauthorized object access, path traversal, MIME spoofing, oversized files, and cross-user attachment linking tests all fail closed.

### Phase 7 — Product features

- Sidebar and thread management.
- Folders/projects and folder instructions.
- Pinning, archiving, search, and branching.
- Memory manager and Temporary Chat.
- Canvas editing/versioning.
- Share snapshots and revocation.
- Markdown/PDF/JSON exports.

**Gate:** Each feature respects user ownership, privacy settings, and deletion rules.

### Phase 8 — Hardening, observability, and release

- Add structured logs, metrics, alerts, and provider health status.
- Add CSP and security headers.
- Run unit, integration, RLS, security, load, and end-to-end tests.
- Validate all provider limits and pricing again.
- Test quota resets across UTC boundaries and five-hour rolling windows.
- Test Tauri and Android deep links and secure storage.
- Build and verify signed release artifacts.
- Publish privacy policy, terms, and data deletion/export instructions.

**Gate:** No P0 security issue, no cross-user data leak, no client-visible secret, no quota bypass, and no mock integration may remain at release.

---

## 20. Test and Security Checklist

### Authentication and authorization

- [ ] Email OTP works for new and existing users.
- [ ] OTP resend and verify rate limits are respected.
- [ ] Google OAuth works with strict allowlisted redirects.
- [ ] PKCE/state validation is implemented for supported clients.
- [ ] Invalid/expired JWTs are rejected by the Worker.
- [ ] User ID is derived from verified JWT, never trusted from request JSON.
- [ ] User A cannot access User B's conversation, messages, folders, memories, Canvas docs, attachments, or share controls.
- [ ] Child rows cannot be moved to an unauthorized parent.
- [ ] Privileged roles and quota policies cannot be self-assigned.

### Quota and abuse

- [ ] Guest allowance is exactly five admitted messages per UTC day per IP hash.
- [ ] Raw IP is not stored in quota records or analytics.
- [ ] Signed-in Free allowance is enforced at 25,000 tokens per rolling five hours.
- [ ] Concurrent requests cannot overspend a quota window.
- [ ] Provider token usage is settled after each attempt.
- [ ] Timeouts with uncertain provider execution do not automatically refund the entire reservation.
- [ ] Retries with the same request ID do not double-consume quota.
- [ ] BYOK quota bypass works only when a valid BYOK key is selected for that request.
- [ ] Server-managed global provider limits are enforced separately from per-user quotas.
- [ ] Cloudflare edge limits are not used as the authoritative ledger.

### AI providers

- [ ] Every configured model ID appears in the provider's current model catalog.
- [ ] Free-tier availability is checked using the real Adlix provider credential.
- [ ] Old/decommissioned Groq IDs are absent.
- [ ] OpenRouter free router cannot reach paid endpoints.
- [ ] Gemini free-tier privacy disclosure is visible.
- [ ] BYOK keys do not appear in logs, URLs, database records, or crash reports.
- [ ] A BYOK failure never silently switches to an Adlix-managed key.
- [ ] Circuit breakers stop retry storms.
- [ ] Model entitlements are enforced in the Worker.

### Search

- [ ] Tavily Search API is called for every successful search action.
- [ ] No static/mock result data reaches production.
- [ ] Basic Search uses one credit per search request.
- [ ] Monthly safety ceiling is enforced.
- [ ] Search failures show `SEARCH_UNAVAILABLE`.
- [ ] Every rendered citation maps to an actual returned source.
- [ ] Model-generated URLs not returned by Tavily are not rendered as search citations.

### Storage

- [ ] Bucket is private.
- [ ] Upload policy checks user and conversation ownership.
- [ ] Download/delete policies prevent cross-user access.
- [ ] Size and file type are validated on the server.
- [ ] File signatures are checked; browser MIME is not trusted.
- [ ] No HTML, script, executable, or unknown format is accepted by default.
- [ ] Signed URLs are short-lived and not persisted in chat records.
- [ ] Unvalidated attachments cannot be passed to the AI provider.
- [ ] Guest cloud uploads are blocked until sign-in.

### Runtime and deployment

- [ ] Static export builds without runtime SSR/API route dependencies.
- [ ] Web, Tauri, and Android clients use the same API contract.
- [ ] CORS is configured for known origins without treating CORS as authorization.
- [ ] Private API responses use no-store caching.
- [ ] Secrets are only in server-side secret stores.
- [ ] Logs contain no API keys, tokens, OTPs, signed URLs, or raw chat content by default.
- [ ] Offline mode is accurately described as cached/local-only functionality.
- [ ] Provider usage limits and free-tier policies are rechecked before release.

---

## 21. Current External Documentation and Verification Sources

The following official documentation was consulted for the provider and platform decisions in this revision. Free-tier limits and model availability can change; these are verification references, not a permanent guarantee.

### Groq

- [Supported Models](https://console.groq.com/docs/models)
- [Rate Limits](https://console.groq.com/docs/rate-limits)
- [Model Deprecations](https://console.groq.com/docs/deprecations)
- [GPT-OSS 20B Model Card](https://console.groq.com/docs/model/openai/gpt-oss-20b)

### OpenRouter

- [Free Model Variant](https://openrouter.ai/docs/guides/routing/model-variants/free)
- [Free Model Collection](https://openrouter.ai/collections/free-models)
- [API Rate Limits](https://openrouter.ai/docs/api_reference/limits)
- [Models Catalog API](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties)

### Gemini

- [Gemini Models](https://ai.google.dev/gemini-api/docs/models)
- [Gemini Developer API Pricing](https://ai.google.dev/gemini-api/docs/pricing)
- [Gemini API Rate Limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Interactions API](https://ai.google.dev/gemini-api/docs/interactions)

### Tavily

- [Tavily Pricing](https://www.tavily.com/pricing)
- [Tavily Search Endpoint and Credit Cost](https://docs.tavily.com/documentation/api-reference/endpoint/search)
- [Tavily Rate Limits](https://tavilyai.mintlify.app/documentation/rate-limits)

### Supabase

- [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Storage Access Control](https://supabase.com/docs/guides/storage/security/access-control)
- [Storage Upload Limits](https://supabase.com/docs/guides/storage/uploads/file-limits)
- [Email OTP / Passwordless Sign-In](https://supabase.com/docs/guides/auth/auth-email-passwordless)
- [Google OAuth](https://supabase.com/docs/guides/auth/social-login/auth-google)

### Cloudflare and OAuth

- [Cloudflare Worker Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- [Cloudflare Workers KV Limits](https://developers.cloudflare.com/kv/platform/limits/)
- [Google OAuth 2.0 Web Server Flow](https://developers.google.com/identity/protocols/oauth2/web-server)

---

## 22. Implementation Rule

Build in the phase order defined in Section 19. Do not begin feature-level chat implementation before the authentication, RLS ownership model, quota reservation RPCs, provider model registry, and secret boundaries are in place.

The release standard is not “the UI works.” The release standard is that the cross-platform client, backend, database, provider integrations, quota system, and attachment storage enforce the same authorization and usage rules under normal operation, concurrent requests, provider failure, and malicious input.
