export type RuntimeTarget = "web" | "tauri" | "capacitor";

export interface ByokCredential {
  provider: "groq" | "openrouter" | "gemini" | "custom";
  apiKey: string;
  baseUrl?: string;
  modelId?: string;
}

export function detectRuntime(): RuntimeTarget {
  if (typeof window === "undefined") return "web";
  const w = window as unknown as Record<string, unknown>;
  if ("__TAURI_INTERNALS__" in w || "__TAURI__" in w) return "tauri";
  if ("Capacitor" in w) return "capacitor";
  return "web";
}

// Session-memory store for BYOK secrets on Web (never plaintext localStorage)
const inMemorySecrets = new Map<string, ByokCredential>();

export const platformAdapter = {
  getRuntime: detectRuntime,

  readLocalJson<T>(key: string, fallback: T): T {
    if (typeof window === "undefined") return fallback;
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  },

  writeLocalJson<T>(key: string, value: T): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore quota exceeded in browser storage
    }
  },

  removeLocalKey(key: string): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  },

  async saveByokCredential(cred: ByokCredential, passphrase?: string): Promise<void> {
    inMemorySecrets.set(cred.provider, cred);

    const runtime = detectRuntime();
    if (runtime === "tauri" || runtime === "capacitor") {
      // Native shells wire secure OS keychain / Android Keystore plugins here
      return;
    }

    // Web: only persist if user supplies an unlock passphrase using AES-GCM WebCrypto
    if (passphrase && typeof window !== "undefined" && window.crypto?.subtle) {
      const enc = new TextEncoder();
      const salt = window.crypto.getRandomValues(new Uint8Array(16));
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const keyMat = await window.crypto.subtle.importKey(
        "raw",
        enc.encode(passphrase),
        "PBKDF2",
        false,
        ["deriveKey"]
      );
      const aesKey = await window.crypto.subtle.deriveKey(
        { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
        keyMat,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt"]
      );
      const all = Array.from(inMemorySecrets.values());
      const cipher = await window.crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        aesKey,
        enc.encode(JSON.stringify(all))
      );
      this.writeLocalJson("adlix_byok_vault_v1", {
        salt: Array.from(salt),
        iv: Array.from(iv),
        data: Array.from(new Uint8Array(cipher)),
      });
    }
  },

  async unlockByokVault(passphrase: string): Promise<ByokCredential[]> {
    if (typeof window === "undefined" || !window.crypto?.subtle) return [];
    const vault = this.readLocalJson<{ salt: number[]; iv: number[]; data: number[] } | null>(
      "adlix_byok_vault_v1",
      null
    );
    if (!vault) return [];

    const enc = new TextEncoder();
    const keyMat = await window.crypto.subtle.importKey(
      "raw",
      enc.encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    const aesKey = await window.crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: new Uint8Array(vault.salt), iterations: 100_000, hash: "SHA-256" },
      keyMat,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    const plain = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(vault.iv) },
      aesKey,
      new Uint8Array(vault.data)
    );
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as ByokCredential[];
    for (const cred of parsed) {
      inMemorySecrets.set(cred.provider, cred);
    }
    return parsed;
  },

  hasEncryptedByokVault(): boolean {
    return Boolean(this.readLocalJson("adlix_byok_vault_v1", null));
  },

  listSessionByok(): ByokCredential[] {
    return Array.from(inMemorySecrets.values());
  },

  getSessionByok(provider: ByokCredential["provider"]): ByokCredential | undefined {
    return inMemorySecrets.get(provider);
  },

  removeSessionByok(provider: ByokCredential["provider"]): void {
    inMemorySecrets.delete(provider);
  },

  clearAllByok(): void {
    inMemorySecrets.clear();
    this.removeLocalKey("adlix_byok_vault_v1");
  },

  async copyText(text: string): Promise<boolean> {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  },

  downloadFile(filename: string, content: string, mimeType = "text/plain;charset=utf-8"): void {
    if (typeof document === "undefined") return;
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = safeName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
};
