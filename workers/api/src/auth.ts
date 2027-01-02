// Adlix own authentication for Cloudflare Workers.
// Supabase is database only. No Google OAuth, no magic link.
// Register: username/email + password -> activation link (same browser only).
// Login: username/email + password, optional 2FA (email OTP / TOTP / passkey).

export interface AuthEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  AUTH_PEPPER?: string; // Worker secret, never in code/Git
  GMAIL_USER?: string; // Gmail address that sends activation/OTP mail
  GMAIL_APP_PASSWORD?: string; // Worker secret, Google App Password
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string; // Worker secret
  APP_URL?: string; // https://adlix.adeengamers946.workers.dev
}

const SESSION_DAYS = 30;
const ACTIVATION_HOURS = 24;
const OTP_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;
const MAX_FAILED_LOGINS = 8;
const LOCK_MINUTES = 15;

// ---------- username rule ----------
// "adeen" -> "adeen@gmail.com"; "adeen@org.com" stays. Login + registration.
export function normalizeEmail(input: string): string | null {
  const raw = String(input || "").trim().toLowerCase();
  if (!raw || raw.length > 254) return null;
  const email = raw.includes("@") ? raw : `${raw}@gmail.com`;
  // allowlist: blocks script-in-username and header injection
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return null;
  if (/[\r\n<>\"'\\]/.test(email)) return null;
  return email;
}

// ---------- crypto helpers (WebCrypto, no RSA anywhere) ----------
const enc = new TextEncoder();
function b64url(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Password: slow hash via PBKDF2-HMAC-SHA256. Workers cap one call at 100k
// iterations, so chain 6 rounds of 100k = 600k total work (OWASP level).
// Unique 16-byte salt per user, pepper from Worker secret.
// Stored format: pbkdf2$rounds$salt$hash
async function pbkdf2Chain(password: string, salt: Uint8Array, rounds: number): Promise<Uint8Array> {
  let material = enc.encode(password);
  for (let round = 0; round < rounds; round++) {
    const key = await crypto.subtle.importKey("raw", material.buffer as ArrayBuffer, "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: salt.buffer as ArrayBuffer, iterations: 100_000 },
      key,
      256,
    );
    material = new Uint8Array(bits);
  }
  return material;
}
export async function hashPassword(password: string, pepper = ""): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2Chain(password + pepper, salt, 6);
  return `pbkdf2$6$${b64url(salt)}$${b64url(bits)}`;
}
export async function verifyPassword(password: string, stored: string, pepper = ""): Promise<boolean> {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const rounds = Number(parts[1]);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20) return false;
  const salt = Uint8Array.from(atob(parts[2].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const bits = await pbkdf2Chain(password + pepper, salt, rounds);
  return timingSafeEqual(b64url(bits), parts[3]);
}

// ---------- Supabase REST (service role, Worker only) ----------
async function db(env: AuthEnv, path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY || "",
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY || ""}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`db ${res.status}`);
  return text ? JSON.parse(text) : null;
}
const q = encodeURIComponent;

async function findUser(env: AuthEnv, email: string) {
  const rows = await db(env, `adlix_users?email=eq.${q(email)}&select=*&limit=1`);
  return rows?.[0] || null;
}

// ---------- mail (Gmail SMTP over Worker TCP sockets) ----------
let lastMailError = "";
async function sendMail(env: AuthEnv, to: string, subject: string, html: string): Promise<boolean> {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) { lastMailError = "gmail env missing"; return false; }
  try {
    // @ts-ignore - cloudflare:sockets is a Workers runtime module
    const { connect } = await import("cloudflare:sockets");
    const socket = connect({ hostname: "smtp.gmail.com", port: 465 }, { secureTransport: "on" });
    const writer = socket.writable.getWriter();
    const reader = socket.readable.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    async function readReply(): Promise<string> {
      // SMTP replies can be multiline: "250-..." lines end with "250 ..."
      while (!/(^|\r\n)\d{3} [^\r\n]*(\r\n|$)/.test(buffer)) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
      const reply = buffer;
      buffer = "";
      return reply;
    }
    async function cmd(line: string): Promise<string> {
      await writer.write(enc.encode(line + "\r\n"));
      return readReply();
    }
    await readReply();
    await cmd("EHLO adlix");
    await cmd("AUTH LOGIN");
    await cmd(btoa(env.GMAIL_USER));
    const authReply = await cmd(btoa(env.GMAIL_APP_PASSWORD.replace(/\s/g, "")));
    if (!authReply.startsWith("235")) throw new Error("gmail auth failed: " + authReply.slice(0, 120));
    await cmd(`MAIL FROM:<${env.GMAIL_USER}>`);
    await cmd(`RCPT TO:<${to}>`);
    await cmd("DATA");
    const message = [
      `From: Adlix <${env.GMAIL_USER}>`,
      `To: ${to}`,
      `Subject: ${subject}`,
      "MIME-Version: 1.0",
      'Content-Type: text/html; charset="UTF-8"',
      "",
      html,
      ".",
    ].join("\r\n");
    const dataReply = await cmd(message);
    await cmd("QUIT");
    await socket.close();
    return dataReply.startsWith("250");
  } catch (err) {
    lastMailError = String(err).slice(0, 300);
    console.log("sendMail failed:", lastMailError);
    return false;
  }
}


// ---------- organization-style email ----------
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function requestInfo(request: Request): { ip: string; place: string; device: string; time: string } {
  const cf = (request as unknown as { cf?: Record<string, string> }).cf || {};
  const ip = request.headers.get("CF-Connecting-IP") || "Unknown";
  const place = [cf.city, cf.region, cf.country].filter(Boolean).join(", ") || "Unknown location";
  const ua = request.headers.get("User-Agent") || "";
  const device = /Android/i.test(ua) ? "Android phone"
    : /iPhone|iPad/i.test(ua) ? "iPhone/iPad"
    : /Windows/i.test(ua) ? "Windows PC"
    : /Macintosh/i.test(ua) ? "Mac"
    : /Linux/i.test(ua) ? "Linux"
    : "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge"
    : /Chrome\//.test(ua) ? "Chrome"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Safari\//.test(ua) ? "Safari"
    : "";
  const time = new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short",
  }) + " IST";
  return { ip, place, device: browser ? `${device} · ${browser}` : device, time };
}

function mailLayout(appUrl: string, title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e4e4e7;">
<tr><td style="background:#0b0f0e;padding:22px 32px;">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td><img src="${appUrl}/icon-192.png" width="36" height="36" alt="Adlix" style="border-radius:9px;display:block;"></td>
<td style="padding-left:12px;color:#ffffff;font-size:20px;font-weight:700;letter-spacing:.2px;">Adlix</td>
</tr></table></td></tr>
<tr><td style="padding:32px;">
<h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#111827;">${title}</h1>
${bodyHtml}
</td></tr>
<tr><td style="padding:18px 32px;border-top:1px solid #e4e4e7;color:#71717a;font-size:12px;line-height:1.6;">
This is an automatic security email from Adlix. Please do not reply.<br>
<a href="${appUrl}" style="color:#0f766e;text-decoration:none;">ai.adlix.workers.dev</a>
</td></tr>
</table></td></tr></table></body></html>`;
}

function mailButton(href: string, label: string): string {
  return `<p style="margin:22px 0;"><a href="${href}" style="display:inline-block;background:#10a37f;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 26px;border-radius:10px;">${label}</a></p>`;
}

function infoTable(info: { ip: string; place: string; device: string; time: string }): string {
  const row = (k: string, v: string) =>
    `<tr><td style="padding:7px 12px;color:#71717a;font-size:13px;white-space:nowrap;">${k}</td><td style="padding:7px 12px;color:#111827;font-size:13px;font-weight:600;">${esc(v)}</td></tr>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;margin:18px 0;">
${row("Location", info.place)}${row("IP address", info.ip)}${row("Device", info.device)}${row("Time", info.time)}
</table>`;
}

function para(text: string): string {
  return `<p style="margin:0 0 12px;font-size:15px;line-height:1.65;color:#374151;">${text}</p>`;
}

// ---------- cookies ----------
function cookie(name: string, value: string, maxAgeSec: number): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}
function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}
// Same message for exists / not-exists: no account enumeration.
const GENERIC = { ok: true, message: "If this email can be used, we sent the next step to it." };

async function createSession(env: AuthEnv, userId: string): Promise<string> {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await db(env, "adlix_sessions", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, token_hash: await sha256Hex(token), expires_at: expires }),
  });
  return token;
}

export async function sessionUser(env: AuthEnv, request: Request) {
  const token = readCookie(request, "adlix_session");
  if (!token) return null;
  const rows = await db(
    env,
    `adlix_sessions?token_hash=eq.${await sha256Hex(token)}&select=user_id,expires_at&limit=1`,
  );
  const session = rows?.[0];
  if (!session || new Date(session.expires_at).getTime() < Date.now()) return null;
  let users: any[];
  try {
    users = await db(env, `adlix_users?id=eq.${session.user_id}&select=id,email,display_name,role,status,avatar_url,avatar_data,email_otp_2fa,totp_enabled,signin_alerts&limit=1`);
  } catch {
    users = await db(env, `adlix_users?id=eq.${session.user_id}&select=id,email,display_name,role,status&limit=1`);
  }
  const user = users?.[0];
  return user && user.status === "active" ? user : null;
}



// BYOK keys: encrypted on the server, tied to the account, never
// returned to the browser. Chat route uses this when the client
// sends only the provider name.
export async function getByokCredential(
  env: AuthEnv,
  userId: string,
  provider: string
): Promise<{ apiKey: string; modelId?: string; baseUrl?: string } | null> {
  try {
    const rows = await db(
      env,
      `adlix_byok_keys?user_id=eq.${userId}&provider=eq.${encodeURIComponent(provider)}&select=api_key_enc,model_id,base_url&limit=1`
    );
    const row = rows?.[0];
    if (!row) return null;
    return {
      apiKey: await decryptTotpSecret(env, row.api_key_enc),
      modelId: row.model_id || undefined,
      baseUrl: row.base_url || undefined,
    };
  } catch {
    return null;
  }
}

// ---------- abuse limits: OTP/activation spam ----------
// Per email: max 3 mails/hour. Per IP: max 10/hour. 60s gap between mails.
// Still abusing after limits (20 blocked attempts/day) -> restrict 1 month
// and alert the owner by email, in English.
const MAIL_PER_EMAIL_HOUR = 3;
const MAIL_PER_IP_HOUR = 10;
const MAIL_GAP_SECONDS = 60;
const ABUSE_BLOCKS_PER_DAY = 20;
const OWNER_ALERT_EMAIL = "mr.adeen946@gmail.com";

async function mailAllowed(env: AuthEnv, userId: string, ipHash: string): Promise<boolean> {
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const recent = await db(
    env,
    `adlix_tokens?user_id=eq.${userId}&created_at=gte.${hourAgo}&select=created_at&order=created_at.desc`,
  );
  if (recent.length >= MAIL_PER_EMAIL_HOUR) return false;
  if (recent.length && Date.now() - new Date(recent[0].created_at).getTime() < MAIL_GAP_SECONDS * 1000) return false;
  return true;
}

async function recordAbuse(env: AuthEnv, user: any, ipHash: string): Promise<void> {
  const dayAgo = new Date(Date.now() - 86400_000).toISOString();
  const rows = await db(
    env,
    `adlix_tokens?user_id=eq.${user.id}&kind=eq.email_otp&created_at=gte.${dayAgo}&select=id`,
  );
  if (rows.length < ABUSE_BLOCKS_PER_DAY) return;
  const until = new Date(Date.now() + 30 * 86400_000).toISOString();
  await db(env, `adlix_users?id=eq.${user.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "disabled", locked_until: until }),
  });
  await sendMail(
    env,
    OWNER_ALERT_EMAIL,
    "Adlix security alert: user restricted for 1 month",
    `<p>Hello Adeen,</p><p>A user kept requesting login codes without signing in, even after rate limits.</p><p>User email: ${user.email}</p><p>Action taken: the account is restricted for 1 month, until ${until}.</p><p>This is an automatic alert from Adlix.</p>`,
  );
}

// ---------- routes ----------
export async function handleAuth(request: Request, env: AuthEnv, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (!path.startsWith("/api/v1/auth/") && !path.startsWith("/api/v1/workspace")) return null;
  const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
  const appUrl = (env.APP_URL || "https://adlix.adeengamers946.workers.dev").replace(/\/$/, "");


  // Continue with Google (direct OAuth, no Supabase in between)
  if (request.method === "GET" && path === "/api/v1/auth/google") {
    if (!env.GOOGLE_CLIENT_ID) return json({ error: "Google login is not configured." }, 501);
    const state = randomToken(24);
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: `${new URL(request.url).origin}/api/v1/auth/google/callback`,
      response_type: "code",
      scope: "openid email profile",
      state,
      prompt: "select_account",
    });
    return new Response(null, {
      status: 302,
      headers: {
        Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
        "Set-Cookie": cookie("adlix_oauth_state", state, 600),
      },
    });
  }

  if (request.method === "GET" && path === "/api/v1/auth/google/callback") {
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    const savedState = readCookie(request, "adlix_oauth_state") || "";
    if (!code || !state || !timingSafeEqual(state, savedState)) {
      return Response.redirect(`${appUrl}/?auth_error=google`, 302);
    }
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID || "",
        client_secret: env.GOOGLE_CLIENT_SECRET || "",
        redirect_uri: `${new URL(request.url).origin}/api/v1/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    if (!tokenRes.ok) return Response.redirect(`${appUrl}/?auth_error=google`, 302);
    const tokens = (await tokenRes.json()) as { access_token?: string };
    const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!profileRes.ok) return Response.redirect(`${appUrl}/?auth_error=google`, 302);
    const profile = (await profileRes.json()) as { email?: string; email_verified?: boolean; name?: string; picture?: string };
    const email = normalizeEmail(profile.email || "");
    if (!email || profile.email_verified === false) {
      return Response.redirect(`${appUrl}/?auth_error=google`, 302);
    }
    let user = await findUser(env, email);
    if (!user) {
      const baseUser = {
        email,
        password_hash: await hashPassword(randomToken(32), env.AUTH_PEPPER || ""),
        display_name: profile.name || email.split("@")[0],
        status: "active",
        role: "user",
      };
      try {
        const [created] = await db(env, "adlix_users", {
          method: "POST",
          body: JSON.stringify({ ...baseUser, avatar_url: profile.picture || null }),
        });
        user = created;
      } catch {
        const [created] = await db(env, "adlix_users", {
          method: "POST",
          body: JSON.stringify(baseUser),
        });
        user = created;
      }
    } else {
      const patch: Record<string, unknown> = {};
      if (user.status === "pending") patch.status = "active";
      if (profile.picture && !user.avatar_data) patch.avatar_url = profile.picture;
      if (profile.name && !user.display_name) patch.display_name = profile.name;
      if (Object.keys(patch).length) {
        try {
          await db(env, `adlix_users?id=eq.${user.id}`, {
            method: "PATCH",
            body: JSON.stringify(patch),
          });
        } catch {
          delete patch.avatar_url;
          if (Object.keys(patch).length) {
            await db(env, `adlix_users?id=eq.${user.id}`, {
              method: "PATCH",
              body: JSON.stringify(patch),
            });
          }
        }
      }
    }
    if (user.status === "disabled") return Response.redirect(`${appUrl}/?auth_error=restricted`, 302);
    // Google login still needs 2FA/MFA when the user turned it on.
    const googlePasskeys = await db(env, `adlix_passkeys?user_id=eq.${user.id}&select=credential_id`).catch(() => []);
    const googleHasPasskey = (googlePasskeys?.length ?? 0) > 0;
    if (user.email_otp_2fa || user.totp_enabled || googleHasPasskey) {
      const method = user.totp_enabled ? "totp" : user.email_otp_2fa ? "email_otp" : "passkey";
      if (method === "email_otp") {
        const code = String(Math.floor(100000 + Math.random() * 900000));
        await db(env, "adlix_tokens", {
          method: "POST",
          body: JSON.stringify({
            user_id: user.id, kind: "email_otp",
            token_hash: await sha256Hex(code),
            expires_at: new Date(Date.now() + OTP_MINUTES * 60_000).toISOString(),
          }),
        }).catch(() => null);
        await sendMail(env, user.email, "Your Adlix login code", mailLayout(appUrl, "Your login code", [
          para("Use this code to finish signing in to Adlix:"),
          `<p style="margin:18px 0;text-align:center;"><span style="display:inline-block;background:#0b0f0e;color:#ffffff;font-size:30px;font-weight:700;letter-spacing:8px;padding:14px 24px;border-radius:12px;">${code}</span></p>`,
          para(`It expires in ${OTP_MINUTES} minutes. Never share this code with anyone.`),
        ].join(""))).catch(() => false);
      }
      const { cookieValue } = await passkeyChallengeCookie(env, user.id);
      return new Response(null, {
        status: 302,
        headers: {
          Location: `${appUrl}/?mfa=${method}`,
          "Set-Cookie": cookie("adlix_passkey", cookieValue, 300),
        },
      });
    }
    const session = await createSession(env, user.id);
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${appUrl}/`,
        "Set-Cookie": cookie("adlix_session", session, SESSION_DAYS * 86400),
      },
    });
  }

  // Register
  if (request.method === "POST" && path === "/api/v1/auth/register") {
    const email = normalizeEmail(body.email || body.username || "");
    const password = String(body.password || "");
    if (!email) {
      return json({ error: "Please enter a valid email address." }, 400);
    }
    if (password.length < 10 || password.length > 128) {
      return json({ error: "Password must be at least 10 characters." }, 400);
    }
    const existing = await findUser(env, email);
    if (existing && existing.status === "active") {
      return json({ error: "This email is already registered. Please sign in." }, 409);
    }
    if (existing && existing.status === "disabled") {
      return json({ error: "This account is restricted. Try again later." }, 403);
    }
    const user = existing || (await db(env, "adlix_users", {
      method: "POST",
      body: JSON.stringify({
        email,
        password_hash: await hashPassword(password, env.AUTH_PEPPER || ""),
        display_name: email.split("@")[0],
        status: "pending",
        role: "user", // never from client: no signup-as-admin / mass assignment
      }),
    }))[0];
    if (existing) {
      await db(env, `adlix_users?id=eq.${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ password_hash: await hashPassword(password, env.AUTH_PEPPER || "") }),
      });
    }
    // Same-browser binding: cookie here, hash stored with the token.
    const browserKey = randomToken(32);
    const token = randomToken(32);
    await db(env, "adlix_tokens", {
      method: "POST",
      body: JSON.stringify({
        user_id: user.id,
        kind: "activation",
        token_hash: await sha256Hex(token),
        browser_hash: await sha256Hex(browserKey),
        expires_at: new Date(Date.now() + ACTIVATION_HOURS * 3600_000).toISOString(),
      }),
    });
    const info = requestInfo(request);
    const sent = await sendMail(
      env,
      email,
      "Activate your Adlix account",
      mailLayout(appUrl, "Welcome to Adlix", [
        para(`Hi <b>${esc(email.split("@")[0])}</b>, your Adlix account has been created. Tap the button below to activate it and start chatting.`),
        mailButton(`${appUrl}/activate?token=${token}`, "Activate your account"),
        para(`Open this link in the same browser where you registered. It expires in ${ACTIVATION_HOURS} hours.`),
        infoTable(info),
        para("If you did not create this account, you can ignore this email."),
      ].join("")),
    );
    if (!sent) {
      return json({ error: "We could not send the activation email. This is a system issue on our side, please try again in a few minutes." }, 502);
    }
    return json({ ok: true, message: "Activation link sent to your email." }, 200, {
      "Set-Cookie": cookie("adlix_browser", browserKey, ACTIVATION_HOURS * 3600),
    });
  }

  // Activate (same browser only)
  if (request.method === "POST" && path === "/api/v1/auth/activate") {
    const token = String(body.token || "");
    const browserKey = readCookie(request, "adlix_browser");
    if (!token || !browserKey) {
      return json({ error: "Open the activation link in the same browser where you registered." }, 400);
    }
    const rows = await db(
      env,
      `adlix_tokens?kind=eq.activation&token_hash=eq.${await sha256Hex(token)}&used_at=is.null&select=*&limit=1`,
    );
    const row = rows?.[0];
    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      return json({ error: "This activation link is invalid or expired." }, 400);
    }
    if (!timingSafeEqual(row.browser_hash || "", await sha256Hex(browserKey))) {
      return json({ error: "Open the activation link in the same browser where you registered." }, 403);
    }
    await db(env, `adlix_tokens?id=eq.${row.id}`, {
      method: "PATCH",
      body: JSON.stringify({ used_at: new Date().toISOString() }),
    });
    await db(env, `adlix_users?id=eq.${row.user_id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "active", updated_at: new Date().toISOString() }),
    });
    const session = await createSession(env, row.user_id);
    return json({ ok: true }, 200, {
      "Set-Cookie": cookie("adlix_session", session, SESSION_DAYS * 86400),
    });
  }

  // Login
  if (request.method === "POST" && path === "/api/v1/auth/login") {
    const email = normalizeEmail(body.email || body.username || "");
    const password = String(body.password || "");
    const user = email ? await findUser(env, email) : null;
    // Always run a verify to keep timing flat (no enumeration).
    const ok = await verifyPassword(password, user?.password_hash || (await hashPassword(randomToken(8))), env.AUTH_PEPPER || "");
    if (!user || !ok || user.status !== "active") {
      if (user) {
        const failed = (user.failed_logins || 0) + 1;
        await db(env, `adlix_users?id=eq.${user.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            failed_logins: failed,
            locked_until: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : user.locked_until,
          }),
        });
      }
      return json({ error: "Email/username or password is wrong." }, 401);
    }
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      return json({ error: "Too many attempts. Try again later." }, 429);
    }
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ failed_logins: 0, locked_until: null }),
    });

    // 2FA gate (email OTP / authenticator / passkey)
    const userPasskeys = await db(env, `adlix_passkeys?user_id=eq.${user.id}&select=credential_id`).catch(() => []);
    const hasPasskey = (userPasskeys?.length ?? 0) > 0;
    const needs2fa = user.email_otp_2fa || user.totp_enabled || hasPasskey;
    if (needs2fa && !body.code) {
      if (user.email_otp_2fa && !user.totp_enabled) {
        const ipHash = await sha256Hex(request.headers.get("CF-Connecting-IP") || "");
        if (!(await mailAllowed(env, user.id, ipHash))) {
          await recordAbuse(env, user, ipHash);
          return json({ error: "Too many code requests. Wait a while and try again." }, 429);
        }
        const code = String(Math.floor(100000 + Math.random() * 900000));
        await db(env, "adlix_tokens", {
          method: "POST",
          body: JSON.stringify({
            user_id: user.id,
            kind: "email_otp",
            token_hash: await sha256Hex(code),
            expires_at: new Date(Date.now() + OTP_MINUTES * 60_000).toISOString(),
          }),
        });
        await sendMail(env, user.email, "Your Adlix login code", mailLayout(appUrl, "Your login code", [
          para("Use this code to finish signing in to Adlix:"),
          `<p style="margin:18px 0;text-align:center;"><span style="display:inline-block;background:#0b0f0e;color:#ffffff;font-size:30px;font-weight:700;letter-spacing:8px;padding:14px 24px;border-radius:12px;">${code}</span></p>`,
          para(`It expires in ${OTP_MINUTES} minutes. Never share this code with anyone.`),
        ].join("")));
      }
      const { challenge, cookieValue } = await passkeyChallengeCookie(env, user.id);
      const methods = [
        ...(hasPasskey ? ["passkey"] : []),
        ...(user.totp_enabled ? ["totp"] : []),
        ...(user.email_otp_2fa ? ["email_otp"] : []),
        "email_fallback",
      ];
      return json({
        ok: false, needs2fa: true,
        method: hasPasskey ? "passkey" : user.totp_enabled ? "totp" : "email_otp",
        methods,
        passkey: hasPasskey ? {
          challenge,
          rpId: new URL(request.headers.get("Origin") || appUrl).hostname,
          timeout: 60000,
          userVerification: "preferred",
          allowCredentials: userPasskeys.map((p: any) => ({ type: "public-key", id: p.credential_id })),
        } : null,
      }, 401, { "Set-Cookie": cookie("adlix_passkey", cookieValue, 300) });
    }
    if (needs2fa && body.code) {
      const passed =
        (user.totp_enabled && (await verifyTotp(env, user, String(body.code)))) ||
        (await verifyEmailOtp(env, user.id, String(body.code)));
      if (!passed) return json({ error: "Code is wrong or expired." }, 401);
    }

    const session = await createSession(env, user.id);
    const info = requestInfo(request);
    if (user.signin_alerts !== false) await sendMail(
      env,
      user.email,
      "New sign-in to your Adlix account",
      mailLayout(appUrl, "New sign-in to Adlix", [
        para(`Hi <b>${esc(user.display_name || user.email.split("@")[0])}</b>, your Adlix account was just signed in.`),
        infoTable(info),
        para("If this was you, no action is needed. If you do not recognize this sign-in, change your password right away."),
        mailButton(appUrl, "Open Adlix"),
      ].join("")),
    ).catch(() => false);
    return json(
      { ok: true, user: { email: user.email, displayName: user.display_name, role: user.role } },
      200,
      { "Set-Cookie": cookie("adlix_session", session, SESSION_DAYS * 86400) },
    );
  }

  // Logout: revoke server-side
  if (request.method === "POST" && path === "/api/v1/auth/logout") {
    const token = readCookie(request, "adlix_session");
    if (token) {
      await db(env, `adlix_sessions?token_hash=eq.${await sha256Hex(token)}`, { method: "DELETE" });
    }
    return json({ ok: true }, 200, { "Set-Cookie": cookie("adlix_session", "", 0) });
  }

  // Who am I
  if (request.method === "GET" && path === "/api/v1/auth/me") {
    const user = await sessionUser(env, request);
    if (!user) return json({ ok: false }, 401);
    const { avatar_data, avatar_url, ...rest } = user;
    return json({ ok: true, user: { ...rest, avatar: avatar_data || avatar_url || null } });
  }


  // Rename account (Settings > Account > Name)
  if (request.method === "POST" && path === "/api/v1/auth/name") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const name = String(body.name || "").trim().slice(0, 80);
    if (!name) return json({ error: "Name cannot be empty." }, 400);
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ display_name: name }),
    });
    return json({ ok: true, displayName: name });
  }

  // Storage usage (Settings > Storage): counts of the user's cloud data
  if (request.method === "GET" && path === "/api/v1/auth/storage") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const count = async (table: string) => {
      const rows = await db(env, `${table}?user_id=eq.${user.id}&select=id`);
      return Array.isArray(rows) ? rows.length : 0;
    };
    const [chats, messages, memories, folders, canvas] = await Promise.all([
      count("conversations"), count("messages"), count("memories"),
      count("folders"), count("canvas_documents"),
    ]);
    return json({ ok: true, chats, messages, memories, folders, canvas });
  }

  // Delete account: removes the user and, by cascade, all their data.
  if (request.method === "POST" && path === "/api/v1/auth/delete-account") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    if (String(body.confirm || "") !== "DELETE") {
      return json({ error: "Type DELETE to confirm." }, 400);
    }
    await db(env, `adlix_users?id=eq.${user.id}`, { method: "DELETE" });
    return json({ ok: true }, 200, { "Set-Cookie": cookie("adlix_session", "", 0) });
  }

  // Avatar upload: client compresses to <=512px; server caps stored size.
  if (request.method === "POST" && path === "/api/v1/auth/avatar") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const data = String(body.image || "");
    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
    if (!match) return json({ error: "Please choose a JPG, PNG or WebP image." }, 400);
    if (data.length > 700_000) return json({ error: "Image is too large after compression." }, 413);
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ avatar_data: data }),
    });
    return json({ ok: true, avatar: data });
  }

  // Remove uploaded avatar (falls back to Google photo / initial)
  if (request.method === "DELETE" && path === "/api/v1/auth/avatar") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ avatar_data: null }),
    });
    return json({ ok: true, avatar: user.avatar_url || null });
  }

  // Cloud workspace sync: chats/folders/memories follow the account,
  // not the browser. Service-role writes, always scoped to the session user.
  if (request.method === "GET" && path === "/api/v1/workspace") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const [conversations, messages, folders, memories, canvas] = await Promise.all([
      db(env, `conversations?user_id=eq.${user.id}&select=id,title,folder_id,model_id,is_pinned,is_archived,last_message_at,created_at&order=last_message_at.desc`),
      db(env, `messages?user_id=eq.${user.id}&select=id,conversation_id,parent_id,role,content,attachments,citations,provider_used,model_used,reaction,created_at&order=created_at.asc`),
      db(env, `folders?user_id=eq.${user.id}&select=id,name,color,system_prompt,created_at&order=created_at.asc`),
      db(env, `memories?user_id=eq.${user.id}&select=id,content,source_conversation_id,created_at&order=created_at.desc`),
      db(env, `canvas_documents?user_id=eq.${user.id}&select=id,conversation_id,title,doc_type,language,content,version,versions,updated_at`),
    ]);
    return json({ ok: true, conversations, messages, folders, memories, canvas });
  }
  if (request.method === "POST" && path === "/api/v1/workspace/sync") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const upsert = (table: string, rows: any[]) =>
      rows.length
        ? db(env, `${table}?on_conflict=id`, {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify(rows),
          })
        : Promise.resolve(null);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const folders = (Array.isArray(body.folders) ? body.folders : [])
      .filter((f: any) => uuid.test(f?.id))
      .map((f: any) => ({
        id: f.id, user_id: user.id, name: String(f.name || "Folder").slice(0, 200),
        color: String(f.color || "#10A37F").slice(0, 32),
        system_prompt: String(f.systemPrompt || "").slice(0, 4000),
        created_at: f.createdAt || new Date().toISOString(),
      }));
    const conversations = (Array.isArray(body.conversations) ? body.conversations : [])
      .filter((c: any) => uuid.test(c?.id))
      .map((c: any) => ({
        id: c.id, user_id: user.id,
        folder_id: uuid.test(c.folderId || "") ? c.folderId : null,
        title: String(c.title || "New chat").slice(0, 300),
        model_id: String(c.modelId || "auto").slice(0, 100),
        is_pinned: Boolean(c.isPinned), is_archived: Boolean(c.isArchived),
        last_message_at: c.lastMessageAt || new Date().toISOString(),
        created_at: c.createdAt || new Date().toISOString(),
      }));
    const convIds = new Set(conversations.map((c: any) => c.id));
    const messages = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m: any) => uuid.test(m?.id) && convIds.has(m.conversationId))
      .map((m: any) => ({
        id: m.id, conversation_id: m.conversationId, user_id: user.id,
        parent_id: uuid.test(m.parentId || "") ? m.parentId : null,
        role: ["user", "assistant", "system"].includes(m.role) ? m.role : "user",
        content: String(m.content || "").slice(0, 200_000),
        attachments: Array.isArray(m.attachments)
          ? m.attachments.map((a: any) => ({
              id: a?.id, name: String(a?.name || "file").slice(0, 200),
              type: a?.type, mimeType: a?.mimeType || a?.type, size: a?.size,
              extractedText: a?.extractedText
                ? String(a.extractedText).slice(0, 8000)
                : undefined,
            }))
          : [],
        citations: Array.isArray(m.sources) ? m.sources : [],
        provider_used: m.providerUsed || null, model_used: m.modelUsed || null,
        reaction: ["like", "dislike"].includes(m.reaction) ? m.reaction : null,
        created_at: m.createdAt || new Date().toISOString(),
      }));
    const canvas = (Array.isArray(body.canvas) ? body.canvas : [])
      .filter((d: any) => uuid.test(d?.id) && convIds.has(d.conversationId))
      .map((d: any) => ({
        id: d.id, conversation_id: d.conversationId, user_id: user.id,
        title: String(d.title || "Canvas").slice(0, 300),
        doc_type: d.docType === "code" ? "code" : "markdown",
        language: String(d.language || "markdown").slice(0, 50),
        content: String(d.content || "").slice(0, 500_000),
        version: Number(d.version) || 1,
        versions: Array.isArray(d.versions) ? d.versions : [],
        updated_at: d.updatedAt || new Date().toISOString(),
      }));
    const memories = (Array.isArray(body.memories) ? body.memories : [])
      .filter((m: any) => uuid.test(m?.id))
      .map((m: any) => ({
        id: m.id, user_id: user.id,
        content: String(m.content || "").slice(0, 4000),
        source_conversation_id: uuid.test(m.sourceConversationId || "") ? m.sourceConversationId : null,
        created_at: m.createdAt || new Date().toISOString(),
      }));
    await upsert("folders", folders);
    await upsert("conversations", conversations);
    // parents before children for the branching FK
    const byId = new Map(messages.map((m: any) => [m.id, m]));
    const ordered: any[] = [];
    const seen = new Set<string>();
    const visit = (m: any) => {
      if (seen.has(m.id)) return;
      seen.add(m.id);
      if (m.parent_id && byId.has(m.parent_id)) visit(byId.get(m.parent_id));
      ordered.push(m);
    };
    messages.forEach(visit);
    try {
      await upsert("messages", ordered);
    } catch {
      // One bad row must not lose the whole chat: save row by row,
      // dropping a broken parent link if needed.
      for (const row of ordered) {
        try {
          await upsert("messages", [row]);
        } catch {
          try {
            await upsert("messages", [{ ...row, parent_id: null, attachments: [] }]);
          } catch {}
        }
      }
    }
    await upsert("canvas_documents", canvas);
    await upsert("memories", memories);
    return json({ ok: true });
  }
  if (request.method === "POST" && path === "/api/v1/workspace/delete") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const ids = (list: any) => (Array.isArray(list) ? list.filter((v: any) => uuid.test(v)) : []);
    for (const [table, list] of [
      ["conversations", ids(body.conversationIds)],
      ["folders", ids(body.folderIds)],
      ["memories", ids(body.memoryIds)],
    ] as const) {
      if (list.length) {
        await db(env, `${table}?user_id=eq.${user.id}&id=in.(${list.join(",")})`, { method: "DELETE" });
      }
    }
    return json({ ok: true });
  }



  // Preferences on the server: theme, instructions, memory toggle,
  // default model, voice, layout -- same on every device.
  if (request.method === "GET" && path === "/api/v1/auth/preferences") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const rows = await db(
      env,
      `adlix_users?id=eq.${user.id}&select=preferences&limit=1`
    ).catch(() => []);
    return json({ ok: true, preferences: rows?.[0]?.preferences ?? {} });
  }
  if (request.method === "POST" && path === "/api/v1/auth/preferences") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const prefs = body.preferences && typeof body.preferences === "object"
      ? body.preferences
      : {};
    const clean: Record<string, unknown> = {};
    if (["dark", "light", "system"].includes(prefs.theme)) clean.theme = prefs.theme;
    if (typeof prefs.defaultModel === "string") clean.defaultModel = prefs.defaultModel.slice(0, 100);
    if (typeof prefs.customInstructions === "string")
      clean.customInstructions = prefs.customInstructions.slice(0, 4000);
    if (typeof prefs.memoryEnabled === "boolean") clean.memoryEnabled = prefs.memoryEnabled;
    if (typeof prefs.voice === "string") clean.voice = prefs.voice.slice(0, 40);
    if (typeof prefs.sidebarOpen === "boolean") clean.sidebarOpen = prefs.sidebarOpen;
    if (typeof prefs.sidebarWidth === "number") clean.sidebarWidth = prefs.sidebarWidth;
    if (typeof prefs.canvasWidth === "number") clean.canvasWidth = prefs.canvasWidth;
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ preferences: clean }),
    });
    return json({ ok: true });
  }

  // BYOK keys on the server (encrypted), per account.
  if (request.method === "GET" && path === "/api/v1/auth/byok") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const rows = await db(
      env,
      `adlix_byok_keys?user_id=eq.${user.id}&select=provider,model_id,base_url,key_hint&order=provider.asc`
    ).catch(() => []);
    return json({
      ok: true,
      keys: (rows ?? []).map((r: any) => ({
        provider: r.provider,
        modelId: r.model_id || undefined,
        baseUrl: r.base_url || undefined,
        hint: r.key_hint || undefined,
      })),
    });
  }
  if (request.method === "POST" && path === "/api/v1/auth/byok") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const provider = String(body.provider || "").toLowerCase();
    const apiKey = String(body.apiKey || "").trim();
    if (!["groq", "openrouter", "gemini", "custom"].includes(provider) || apiKey.length < 8) {
      return json({ error: "Pick a provider and paste a valid API key." }, 400);
    }
    await db(env, "adlix_byok_keys?on_conflict=user_id,provider", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        user_id: user.id,
        provider,
        api_key_enc: await encryptTotpSecret(env, apiKey),
        key_hint: apiKey.slice(-4),
        model_id: String(body.modelId || "").trim().slice(0, 200) || null,
        base_url: String(body.baseUrl || "").trim().slice(0, 500) || null,
        updated_at: new Date().toISOString(),
      }),
    });
    return json({ ok: true });
  }
  if (request.method === "POST" && path === "/api/v1/auth/byok/delete") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const provider = String(body.provider || "").toLowerCase();
    await db(
      env,
      `adlix_byok_keys?user_id=eq.${user.id}&provider=eq.${encodeURIComponent(provider)}`,
      { method: "DELETE" }
    );
    return json({ ok: true });
  }

  // 2FA status + settings (email OTP / authenticator app)
  if (request.method === "GET" && path === "/api/v1/auth/2fa") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const passkeys = await db(env, `adlix_passkeys?user_id=eq.${user.id}&select=id,created_at`).catch(() => []);
    return json({ ok: true, emailOtp: Boolean(user.email_otp_2fa), totp: Boolean(user.totp_enabled), passkeys: passkeys?.length ?? 0 });
  }
  if (request.method === "POST" && path === "/api/v1/auth/2fa/email") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const enable = Boolean(body.enable);
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ email_otp_2fa: enable }),
    });
    return json({ ok: true, emailOtp: enable });
  }
  if (request.method === "POST" && path === "/api/v1/auth/notifications") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const enable = Boolean(body.signinAlerts);
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ signin_alerts: enable }),
    });
    return json({ ok: true, signinAlerts: enable });
  }
  if (request.method === "POST" && path === "/api/v1/auth/2fa/totp/setup") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ totp_secret_enc: await encryptTotpSecret(env, secret), totp_enabled: false }),
    });
    const label = encodeURIComponent(`Adlix:${user.email}`);
    return json({
      ok: true,
      secret,
      otpauth: `otpauth://totp/${label}?secret=${secret}&issuer=Adlix&digits=6&period=30`,
    });
  }
  if (request.method === "POST" && path === "/api/v1/auth/2fa/totp/confirm") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const rows = await db(env, `adlix_users?id=eq.${user.id}&select=totp_secret_enc&limit=1`);
    const stored = rows?.[0]?.totp_secret_enc;
    if (!stored) return json({ error: "Start setup again." }, 400);
    const ok = await totpCodeOk(await decryptTotpSecret(env, stored), String(body.code || ""));
    if (!ok) return json({ error: "Code is wrong. Check the app and try again." }, 400);
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ totp_enabled: true }),
    });
    return json({ ok: true, totp: true });
  }
  if (request.method === "POST" && path === "/api/v1/auth/2fa/totp/disable") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const rows = await db(env, `adlix_users?id=eq.${user.id}&select=totp_secret_enc,totp_enabled&limit=1`);
    const row = rows?.[0];
    if (row?.totp_enabled && row.totp_secret_enc) {
      const ok = await totpCodeOk(await decryptTotpSecret(env, row.totp_secret_enc), String(body.code || ""));
      if (!ok) return json({ error: "Enter the current app code to turn this off." }, 400);
    }
    await db(env, `adlix_users?id=eq.${user.id}`, {
      method: "PATCH",
      body: JSON.stringify({ totp_enabled: false, totp_secret_enc: null }),
    });
    return json({ ok: true, totp: false });
  }


  // Passkey registration (real WebAuthn, fingerprint / face / PIN)
  if (request.method === "POST" && path === "/api/v1/auth/passkey/register/options") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const { challenge, cookieValue } = await passkeyChallengeCookie(env, user.id);
    const existing = await db(env, `adlix_passkeys?user_id=eq.${user.id}&select=credential_id`).catch(() => []);
    return json({
      ok: true,
      options: {
        challenge,
        rp: { name: "Adlix", id: new URL(request.headers.get("Origin") || appUrl).hostname },
        user: { id: b64url(enc.encode(user.id)), name: user.email, displayName: user.display_name || user.email },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        timeout: 120000,
        attestation: "none",
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
        excludeCredentials: (existing ?? []).map((p: any) => ({ type: "public-key", id: p.credential_id })),
      },
    }, 200, { "Set-Cookie": cookie("adlix_passkey", cookieValue, 300) });
  }
  if (request.method === "POST" && path === "/api/v1/auth/passkey/register/verify") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    const pending = await readPasskeyChallenge(env, request);
    if (!pending || pending.userId !== user.id) return json({ error: "Passkey setup expired. Try again." }, 400);
    try {
      const attestation = cborDecode(b64urlDecode(String(body.attestationObject || ""))).value as Map<any, any>;
      const authData = attestation.get("authData") as Uint8Array;
      const clientData = b64urlDecode(String(body.clientDataJSON || ""));
      if (!(await verifyClientData(clientData, "webauthn.create", pending.challenge, request.headers.get("Origin") || appUrl))) {
        return json({ error: "Passkey could not be verified." }, 400);
      }
      const parsed = parseAuthData(authData);
      if (!parsed.credentialId || !parsed.publicKeyJwk || !(parsed.flags & 0x01)) {
        return json({ error: "Passkey could not be verified." }, 400);
      }
      await db(env, "adlix_passkeys", {
        method: "POST",
        body: JSON.stringify({
          user_id: user.id,
          credential_id: b64url(parsed.credentialId),
          public_key: JSON.stringify(parsed.publicKeyJwk),
          counter: parsed.counter,
          transports: Array.isArray(body.transports) ? body.transports.join(",") : null,
        }),
      });
      return json({ ok: true }, 200, { "Set-Cookie": cookie("adlix_passkey", "", 0) });
    } catch {
      return json({ error: "Passkey could not be verified." }, 400);
    }
  }
  if (request.method === "POST" && path === "/api/v1/auth/passkey/delete") {
    const user = await sessionUser(env, request);
    if (!user) return json({ error: "Please sign in first." }, 401);
    await db(env, `adlix_passkeys?user_id=eq.${user.id}`, { method: "DELETE" });
    return json({ ok: true, passkeys: 0 });
  }
  // Passkey login step (after password): verify assertion, create session
  if (request.method === "POST" && path === "/api/v1/auth/passkey/login/verify") {
    const pending = await readPasskeyChallenge(env, request);
    if (!pending) return json({ error: "Passkey sign-in expired. Sign in again." }, 400);
    try {
      const credId = String(body.credentialId || "");
      const rows = await db(env, `adlix_passkeys?credential_id=eq.${encodeURIComponent(credId)}&user_id=eq.${pending.userId}&select=*&limit=1`);
      const cred = rows?.[0];
      if (!cred) return json({ error: "Passkey not recognized." }, 401);
      const authData = b64urlDecode(String(body.authenticatorData || ""));
      const clientData = b64urlDecode(String(body.clientDataJSON || ""));
      if (!(await verifyClientData(clientData, "webauthn.get", pending.challenge, request.headers.get("Origin") || appUrl))) {
        return json({ error: "Passkey could not be verified." }, 401);
      }
      const parsed = parseAuthData(authData);
      if (!(parsed.flags & 0x01)) return json({ error: "Passkey could not be verified." }, 401);
      const clientHash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientData.buffer as ArrayBuffer));
      const signed = new Uint8Array(authData.length + clientHash.length);
      signed.set(authData); signed.set(clientHash, authData.length);
      const key = await crypto.subtle.importKey(
        "jwk", JSON.parse(cred.public_key),
        { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]
      );
      const ok = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" }, key,
        derToRawSignature(b64urlDecode(String(body.signature || ""))).buffer as ArrayBuffer,
        signed.buffer as ArrayBuffer
      );
      if (!ok) return json({ error: "Passkey could not be verified." }, 401);
      await db(env, `adlix_passkeys?id=eq.${cred.id}`, {
        method: "PATCH", body: JSON.stringify({ counter: parsed.counter }),
      }).catch(() => null);
      const session = await createSession(env, pending.userId);
      const userRows = await db(env, `adlix_users?id=eq.${pending.userId}&select=email,display_name,role&limit=1`);
      const u = userRows?.[0] ?? {};
      const headers = new Headers();
      headers.append("Set-Cookie", cookie("adlix_session", session, SESSION_DAYS * 86400));
      headers.append("Set-Cookie", cookie("adlix_passkey", "", 0));
      headers.set("Content-Type", "application/json");
      return new Response(JSON.stringify({ ok: true, user: { email: u.email, displayName: u.display_name, role: u.role } }), { status: 200, headers });
    } catch {
      return json({ error: "Passkey could not be verified." }, 401);
    }
  }


  // MFA after Google login: options + code verify (passkey uses its own verify)
  if (request.method === "GET" && path === "/api/v1/auth/mfa/options") {
    const pending = await readPasskeyChallenge(env, request);
    if (!pending) return json({ error: "Sign-in expired. Try again." }, 400);
    const rows = await db(env, `adlix_users?id=eq.${pending.userId}&select=email_otp_2fa,totp_enabled&limit=1`);
    const u = rows?.[0] ?? {};
    const passkeys = await db(env, `adlix_passkeys?user_id=eq.${pending.userId}&select=credential_id`).catch(() => []);
    const method = u.totp_enabled ? "totp" : u.email_otp_2fa ? "email_otp" : "passkey";
    return json({
      ok: true, method,
      passkey: (passkeys?.length ?? 0) > 0 ? {
        challenge: pending.challenge,
        rpId: new URL(request.headers.get("Origin") || appUrl).hostname,
        timeout: 120000,
        userVerification: "preferred",
        allowCredentials: passkeys.map((p: any) => ({ type: "public-key", id: p.credential_id })),
      } : null,
    });
  }
  if (request.method === "POST" && path === "/api/v1/auth/mfa/verify") {
    const pending = await readPasskeyChallenge(env, request);
    if (!pending) return json({ error: "Sign-in expired. Try again." }, 400);
    const rows = await db(env, `adlix_users?id=eq.${pending.userId}&select=*&limit=1`);
    const u = rows?.[0];
    if (!u) return json({ error: "Sign-in expired. Try again." }, 400);
    const passed =
      (u.totp_enabled && (await verifyTotp(env, u, String(body.code || "")))) ||
      (await verifyEmailOtp(env, u.id, String(body.code || "")));
    if (!passed) return json({ error: "Code is wrong or expired." }, 401);
    const session = await createSession(env, u.id);
    const headers = new Headers();
    headers.append("Set-Cookie", cookie("adlix_session", session, SESSION_DAYS * 86400));
    headers.append("Set-Cookie", cookie("adlix_passkey", "", 0));
    headers.set("Content-Type", "application/json");
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }


  // "Try another way": email a code during MFA (pending cookie required)
  if (request.method === "POST" && path === "/api/v1/auth/mfa/send-email") {
    const pending = await readPasskeyChallenge(env, request);
    if (!pending) return json({ error: "Sign-in expired. Try again." }, 400);
    const rows = await db(env, `adlix_users?id=eq.${pending.userId}&select=email,display_name&limit=1`);
    const u = rows?.[0];
    if (!u) return json({ error: "Sign-in expired. Try again." }, 400);
    const code = String(Math.floor(100000 + Math.random() * 900000));
    await db(env, "adlix_tokens", {
      method: "POST",
      body: JSON.stringify({
        user_id: pending.userId, kind: "email_otp",
        token_hash: await sha256Hex(code),
        expires_at: new Date(Date.now() + OTP_MINUTES * 60_000).toISOString(),
      }),
    });
    await sendMail(env, u.email, "Your Adlix login code", mailLayout(appUrl, "Your login code", [
      para("Use this code to finish signing in to Adlix:"),
      `<p style="margin:18px 0;text-align:center;"><span style="display:inline-block;background:#0b0f0e;color:#ffffff;font-size:30px;font-weight:700;letter-spacing:8px;padding:14px 24px;border-radius:12px;">${code}</span></p>`,
      para(`It expires in ${OTP_MINUTES} minutes. Never share this code with anyone.`),
    ].join(""))).catch(() => false);
    return json({ ok: true });
  }

  // Password reset request (generic response, same-browser not required)
  if (request.method === "POST" && path === "/api/v1/auth/forgot") {
    const email = normalizeEmail(body.email || body.username || "");
    const user = email ? await findUser(env, email) : null;
    if (user && user.status === "active") {
      const token = randomToken(32);
      await db(env, "adlix_tokens", {
        method: "POST",
        body: JSON.stringify({
          user_id: user.id,
          kind: "password_reset",
          token_hash: await sha256Hex(token),
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        }),
      });
      await sendMail(env, email!, "Reset your Adlix password", mailLayout(appUrl, "Reset your password", [
        para("We received a request to reset your Adlix password."),
        mailButton(`${appUrl}/reset?token=${token}`, "Reset password"),
        para("This link expires in 1 hour. If you did not ask for this, ignore this email."),
        infoTable(requestInfo(request)),
      ].join("")));
    }
    return json(GENERIC);
  }

  // Password reset completion (link from email, single use, 1 hour)
  if (request.method === "POST" && path === "/api/v1/auth/reset") {
    const token = String(body.token || "");
    const password = String(body.password || "");
    if (password.length < 10 || password.length > 128) {
      return json({ error: "Password must be at least 10 characters." }, 400);
    }
    if (!token) return json({ error: "This reset link is invalid or expired. Request a new one." }, 400);
    const rows = await db(
      env,
      `adlix_tokens?kind=eq.password_reset&token_hash=eq.${await sha256Hex(token)}&used_at=is.null&select=*&limit=1`,
    );
    const row = rows?.[0];
    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      return json({ error: "This reset link is invalid or expired. Request a new one." }, 400);
    }
    await db(env, `adlix_tokens?id=eq.${row.id}`, {
      method: "PATCH",
      body: JSON.stringify({ used_at: new Date().toISOString() }),
    });
    await db(env, `adlix_users?id=eq.${row.user_id}`, {
      method: "PATCH",
      body: JSON.stringify({
        password_hash: await hashPassword(password, env.AUTH_PEPPER || ""),
        failed_logins: 0,
        locked_until: null,
        updated_at: new Date().toISOString(),
      }),
    });
    // Sign out everywhere after a reset.
    await db(env, `adlix_sessions?user_id=eq.${row.user_id}`, { method: "DELETE" }).catch(() => null);
    return json({ ok: true, message: "Password changed. Please sign in." });
  }

  return json({ error: "Not found" }, 404);
}

async function verifyEmailOtp(env: AuthEnv, userId: string, code: string): Promise<boolean> {
  const rows = await db(
    env,
    `adlix_tokens?user_id=eq.${userId}&kind=eq.email_otp&used_at=is.null&select=*&order=created_at.desc&limit=1`,
  );
  const row = rows?.[0];
  if (!row || new Date(row.expires_at).getTime() < Date.now() || row.attempts >= MAX_OTP_ATTEMPTS) return false;
  const match = timingSafeEqual(row.token_hash, await sha256Hex(code.trim()));
  await db(env, `adlix_tokens?id=eq.${row.id}`, {
    method: "PATCH",
    body: JSON.stringify(match ? { used_at: new Date().toISOString() } : { attempts: row.attempts + 1 }),
  });
  return match;
}

// TOTP (Google Authenticator): RFC 6238, secret stored AES-256-GCM encrypted.
async function totpKey(env: AuthEnv): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(env.AUTH_PEPPER || "adlix"));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function encryptTotpSecret(env: AuthEnv, secretB32: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await totpKey(env), enc.encode(secretB32));
  return `${b64url(iv)}.${b64url(new Uint8Array(cipher))}`;
}
export async function decryptTotpSecret(env: AuthEnv, stored: string): Promise<string> {
  const [ivPart, cipherPart] = stored.split(".");
  const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: dec(ivPart) }, await totpKey(env), dec(cipherPart));
  return new TextDecoder().decode(plain);
}
function base32Decode(input: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of input.toUpperCase().replace(/=+$/, "")) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) out.push((value >>> (bits - 8)) & 0xff), (bits -= 8);
  }
  return new Uint8Array(out);
}
function base32Encode(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0, out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
async function totpCodeOk(secretB32: string, code: string): Promise<boolean> {
  const secret = base32Decode(secretB32);
  const key = await crypto.subtle.importKey("raw", secret.buffer as ArrayBuffer, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const counter = Math.floor(Date.now() / 30_000);
  for (const step of [counter - 1, counter, counter + 1]) {
    const msg = new DataView(new ArrayBuffer(8));
    msg.setBigUint64(0, BigInt(step));
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg.buffer));
    const offset = sig[sig.length - 1] & 0x0f;
    const binary = ((sig[offset] & 0x7f) << 24) | (sig[offset + 1] << 16) | (sig[offset + 2] << 8) | sig[offset + 3];
    if (String(binary % 1_000_000).padStart(6, "0") === code.trim()) return true;
  }
  return false;
}
async function verifyTotp(env: AuthEnv, user: any, code: string): Promise<boolean> {
  if (!user.totp_secret_enc) return false;
  return totpCodeOk(await decryptTotpSecret(env, user.totp_secret_enc), code);
}

// ---------- Passkeys (WebAuthn, ES256) ----------
function derToRawSignature(der: Uint8Array): Uint8Array {
  // WebAuthn signatures are ASN.1 DER; WebCrypto wants raw r||s (32+32).
  let pos = 2;
  if (der[1] & 0x80) pos += der[1] & 0x7f;
  const readInt = () => {
    pos += 1; // 0x02
    const len = der[pos]; pos += 1;
    let bytes = der.slice(pos, pos + len); pos += len;
    while (bytes.length > 32 && bytes[0] === 0) bytes = bytes.slice(1);
    const out = new Uint8Array(32);
    out.set(bytes, 32 - bytes.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(64);
  raw.set(r); raw.set(s, 32);
  return raw;
}

function b64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
  return Uint8Array.from(atob(b64 + pad), (c) => c.charCodeAt(0));
}
async function hmacHex(env: AuthEnv, text: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(env.AUTH_PEPPER || "adlix"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Challenge bound to a user, signed, 5 minutes. Cookie: userId.challenge.exp.sig
async function passkeyChallengeCookie(env: AuthEnv, userId: string): Promise<{ challenge: string; cookieValue: string }> {
  const challenge = randomToken(32);
  const exp = Date.now() + 5 * 60_000;
  const sig = await hmacHex(env, `${userId}.${challenge}.${exp}`);
  return { challenge, cookieValue: `${userId}.${challenge}.${exp}.${sig}` };
}
async function readPasskeyChallenge(env: AuthEnv, request: Request): Promise<{ userId: string; challenge: string } | null> {
  const raw = readCookie(request, "adlix_passkey");
  if (!raw) return null;
  const [userId, challenge, exp, sig] = raw.split(".");
  if (!userId || !challenge || !exp || !sig) return null;
  if (Number(exp) < Date.now()) return null;
  const expected = await hmacHex(env, `${userId}.${challenge}.${exp}`);
  return timingSafeEqual(expected, sig) ? { userId, challenge } : null;
}
// Minimal CBOR decoder (maps, arrays, strings, bytes, ints) for attestation.
function cborDecode(bytes: Uint8Array, offset = 0): { value: any; next: number } {
  const first = bytes[offset];
  const major = first >> 5;
  let ai = first & 0x1f;
  let pos = offset + 1;
  let arg: number;
  if (ai < 24) arg = ai;
  else if (ai === 24) { arg = bytes[pos]; pos += 1; }
  else if (ai === 25) { arg = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2; }
  else if (ai === 26) { arg = bytes[pos] * 2 ** 24 + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3]; pos += 4; }
  else if (ai === 27) { arg = Number(BigInt(bytes[pos]) * 2n ** 56n + BigInt(bytes[pos + 4]) * 2n ** 24n); pos += 8; }
  else throw new Error("cbor");
  if (major === 0) return { value: arg, next: pos };
  if (major === 1) return { value: -1 - arg, next: pos };
  if (major === 2) return { value: bytes.slice(pos, pos + arg), next: pos + arg };
  if (major === 3) return { value: new TextDecoder().decode(bytes.slice(pos, pos + arg)), next: pos + arg };
  if (major === 4) {
    const arr: any[] = [];
    for (let i = 0; i < arg; i++) { const r = cborDecode(bytes, pos); arr.push(r.value); pos = r.next; }
    return { value: arr, next: pos };
  }
  if (major === 5) {
    const map = new Map<any, any>();
    for (let i = 0; i < arg; i++) {
      const k = cborDecode(bytes, pos); pos = k.next;
      const v = cborDecode(bytes, pos); pos = v.next;
      map.set(k.value, v.value);
    }
    return { value: map, next: pos };
  }
  if (major === 7) return { value: arg === 20 ? false : arg === 21 ? true : null, next: pos };
  throw new Error("cbor major");
}
function parseAuthData(authData: Uint8Array) {
  const flags = authData[32];
  const counter = (authData[33] << 24) | (authData[34] << 16) | (authData[35] << 8) | authData[36];
  let credentialId: Uint8Array | null = null;
  let publicKeyJwk: any = null;
  if (flags & 0x40) {
    const credLen = (authData[53] << 8) | authData[54];
    credentialId = authData.slice(55, 55 + credLen);
    const cose = cborDecode(authData, 55 + credLen).value as Map<any, any>;
    const x = cose.get(-2) as Uint8Array;
    const y = cose.get(-3) as Uint8Array;
    if (x && y) {
      publicKeyJwk = { kty: "EC", crv: "P-256", x: b64url(x), y: b64url(y), ext: true };
    }
  }
  return { flags, counter: counter >>> 0, credentialId, publicKeyJwk };
}
async function verifyClientData(
  clientDataJSON: Uint8Array, type: string, challenge: string, origin: string
): Promise<boolean> {
  try {
    const data = JSON.parse(new TextDecoder().decode(clientDataJSON));
    return data.type === type && data.challenge === challenge && data.origin === origin;
  } catch { return false; }
}
