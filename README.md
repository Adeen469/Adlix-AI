# Adlix — Cross-Platform AI Chat Workspace

Adlix is a ChatGPT-style conversational AI workspace built with **Next.js (App Router static export)**, **TypeScript**, **Tailwind CSS v4**, **Supabase (Auth, PostgreSQL + RLS, Private Storage)**, and **Cloudflare (Pages + Workers + KV + Rate Limiting)**. The same static client bundle (`out/`) ships to **Web**, **Desktop (Tauri v2)**, and **Android (Capacitor)**.

---

## Core Architecture & Folder Structure

```text
adlix/
├── src/
│   ├── app/                  # Next.js App Router pages (/ and /share/?token=...)
│   ├── components/
│   │   ├── adlix/            # Sidebar, TopBar, ChatViewport, PromptComposer, CanvasPanel, Modals
│   │   └── ui/               # Isolated SectionErrorBoundary, Dialog, Toast
│   ├── lib/
│   │   ├── api/              # Typed SSE + REST client targeting Cloudflare Worker / Express
│   │   ├── store/            # Branching tree resolver, Markdown export, Memory extractor
│   │   └── supabase/         # Browser PKCE & Email OTP Supabase client
│   ├── platform/             # Runtime adapter (Web DOM · Tauri IPC · Capacitor Keystore)
│   ├── server/               # Express parity handlers, AI router, Quota engine, Tavily Search, SSRF
│   └── shared/               # Centralized config defaults & Zod API contracts
├── workers/api/              # Production Cloudflare Worker API (wrangler.toml + src/index.ts)
├── apps/
│   ├── desktop/src-tauri/    # Tauri v2 desktop wrapper (points to ../../out)
│   └── android/              # Capacitor Android configuration (points to ../../out)
├── supabase/
│   ├── migrations/           # SQL tables, composite ownership FKs, RLS policies, private bucket & RPCs
│   └── tests/                # Fail-closed RLS & privilege verification SQL
├── tests/unit/               # Node built-in unit tests (quota concurrency, SSRF, magic bytes, branching)
└── server.ts                 # Local Express + Next.js parity server on port 3000
```

---

## Verified Free-Tier Provider & Quota Design

- **Guest Mode**: `5` AI messages per UTC day keyed by privacy-preserving IP HMAC-SHA-256 (`CF-Connecting-IP`). Accesses fast small models only (`openai/gpt-oss-20b`, `openrouter/free`, `gemini-3.1-flash-lite`).
- **Signed-in Free Tier**: `25,000` tokens per rolling 5-hour window enforced atomically via Supabase Postgres RPCs (`reserve_user_quota` / `settle_user_quota`). Unlocks larger models (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `gemini-helium`) and private cloud attachments.
- **Auto Fallback Routing**: `Groq (openai/gpt-oss-20b)` → `OpenRouter (openrouter/free)` → `Gemini (gemini-3.1-flash-lite)` on transient 429/5xx outages.
- **Optional BYOK**: Users can configure Groq, OpenRouter, Gemini, or HTTPS custom OpenAI-compatible keys in **Settings → Providers (BYOK)** (kept in session memory or WebCrypto AES-GCM encrypted vault). BYOK requests bypass Adlix's token quota and never silently fall back to Adlix server keys.
- **Real Web Search**: Powered by **Tavily Search API** (`search_depth: "basic"`, `900` credits/month safety ceiling). Returns verified sources or displays `SEARCH_UNAVAILABLE` if unconfigured/exhausted.

---

## Setup Guide

### 1. Environment Variables

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

**Public client variables** (embedded in static `out/`):
- `NEXT_PUBLIC_SUPABASE_URL` — Your Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Your Supabase publishable/anon key
- `NEXT_PUBLIC_API_BASE_URL` — Leave blank locally (`""` uses same-origin `/api/v1`); set to `https://adlix-api.<your-subdomain>.workers.dev` in production

**Server / Cloudflare Worker secrets** (never exposed to client):
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `TAVILY_API_KEY`
- `GUEST_IP_HASH_SECRET` — Random 32+ byte hex secret for IP HMAC

### 2. Supabase Database, Auth & Storage Setup

1. Create a free Supabase project at [supabase.com](https://supabase.com).
2. Open the **SQL Editor** and run the migrations in order:
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_storage_and_rpcs.sql`
3. Verify RLS & RPC privileges by running `supabase/tests/rls_smoke_test.sql`.
4. Under **Authentication → Providers**:
   - Enable **Email** (OTP enabled; ensure the email template includes `{{ .Token }}` for 6-digit OTP login).
   - Enable **Google** OAuth and add your redirect URLs (`http://localhost:3000/`, `https://<your-pages-domain>/`, `adlix://auth/callback`).

### 3. Local Development

```bash
npm install
npm run test       # Run unit tests (quota, SSRF, magic bytes, branching)
npm run dev        # Starts Express API + Next.js on http://localhost:3000
```

### 4. Deploy Backend to Cloudflare Workers (Free Tier)

```bash
cd workers/api
npx wrangler kv namespace create ADLIX_CACHE_KV
# Paste the returned KV ID into workers/api/wrangler.toml

npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_ANON_KEY
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put TAVILY_API_KEY
npx wrangler secret put GUEST_IP_HASH_SECRET

npx wrangler deploy
```

### 5. Deploy Frontend to Cloudflare Pages (Free Tier)

```bash
NEXT_PUBLIC_API_BASE_URL=https://adlix-api.<your-subdomain>.workers.dev \
NEXT_PUBLIC_SUPABASE_URL=https://<your-project>.supabase.co \
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-key> \
npm run build

npx wrangler pages deploy out --project-name adlix
```

### 6. Build Desktop App (Tauri) & Android APK (Capacitor)

- **Desktop (Tauri v2)**:
  ```bash
  npm run build
  cd apps/desktop
  cargo tauri build
  ```
- **Android APK (Capacitor)**:
  ```bash
  npm run build
  cd apps/android
  npx cap sync android
  npx cap open android   # Build signed APK/AAB via Android Studio or Gradle
  ```
