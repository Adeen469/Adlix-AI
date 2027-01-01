import type {
  ChatRequest,
  ModelCatalogItem,
  SearchSource,
  UsageSummary,
} from "../../shared/contracts";

function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (!configured) return "";
  return configured.replace(/\/+$/, "");
}

const GUEST_ID_STORAGE_KEY = "adlix-guest-id";

function guestIdHeaders(): Record<string, string> {
  try {
    const guestId = window.localStorage.getItem(GUEST_ID_STORAGE_KEY);
    return guestId ? { "X-Guest-Id": guestId } : {};
  } catch {
    return {};
  }
}

function saveGuestId(guestId: unknown): void {
  if (typeof guestId !== "string" || !guestId) return;
  try {
    window.localStorage.setItem(GUEST_ID_STORAGE_KEY, guestId);
  } catch {
    // localStorage unavailable; the cookie still carries the guest ID.
  }
}

export interface StreamCallbacks {
  onStarted?: (data: { requestId: string }) => void;
  onDelta?: (text: string) => void;
  onSources?: (sources: SearchSource[]) => void;
  onSearchError?: (err: { code: string; message: string }) => void;
  onUsageUpdated?: (quota: UsageSummary["quota"] & { accuracy?: string }) => void;
  onCompleted?: (data: {
    requestId: string;
    provider: string;
    modelUsed: string;
    inputTokens: number;
    outputTokens: number;
    isEstimated: boolean;
  }) => void;
  onError?: (err: { code: string; message: string }) => void;
}

export async function fetchModels(accessToken?: string): Promise<{
  tier: "guest" | "free";
  models: ModelCatalogItem[];
  providersConfigured?: Record<string, boolean>;
}> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/models`, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
  });
  if (!res.ok) throw new Error("Failed to fetch models");
  return res.json();
}

export async function fetchUsage(accessToken?: string): Promise<UsageSummary> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/usage`, {
    headers: {
      ...guestIdHeaders(),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to fetch usage");
  const data = (await res.json()) as UsageSummary & { guestId?: string };
  saveGuestId(data.guestId);
  return data;
}

export async function streamChat(
  payload: ChatRequest,
  callbacks: StreamCallbacks,
  options: { accessToken?: string; signal?: AbortSignal }
): Promise<void> {
  const headers: Record<string, string> = {
    ...guestIdHeaders(),
    "Content-Type": "application/json",
  };
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  const res = await fetch(`${getApiBaseUrl()}/api/v1/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    credentials: "include",
    signal: options.signal,
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as {
      code?: string;
      message?: string;
      quota?: UsageSummary["quota"];
    };
    if (errJson.quota) callbacks.onUsageUpdated?.(errJson.quota);
    callbacks.onError?.({
      code: errJson.code || "INTERNAL_ERROR",
      message: errJson.message || `Request failed (${res.status})`,
    });
    return;
  }

  if (!res.body) {
    callbacks.onError?.({ code: "INTERNAL_ERROR", message: "Empty response stream." });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "message";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        const rawData = line.slice(5).trim();
        if (!rawData) continue;
        try {
          const parsed = JSON.parse(rawData);
          if (currentEvent === "message.started") callbacks.onStarted?.(parsed);
          else if (currentEvent === "message.delta") callbacks.onDelta?.(parsed.text || "");
          else if (currentEvent === "source.list") callbacks.onSources?.(parsed.sources || []);
          else if (currentEvent === "search.error") callbacks.onSearchError?.(parsed);
          else if (currentEvent === "usage.updated") callbacks.onUsageUpdated?.(parsed);
          else if (currentEvent === "message.completed") callbacks.onCompleted?.(parsed);
          else if (currentEvent === "message.error") callbacks.onError?.(parsed);
        } catch {
          // ignore malformed SSE frame
        }
      }
    }
  }
}

export async function createShareSnapshot(
  payload: {
    conversationId: string;
    title: string;
    messages: Array<{
      role: "user" | "assistant";
      content: string;
      createdAt: string;
      modelUsed?: string;
      sources?: Array<{ title: string; url: string; domain: string }>;
    }>;
  },
  accessToken?: string
): Promise<{ id: string; token: string; createdAt: string }> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/share`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.message || "Failed to create share link");
  }
  return res.json();
}

export async function revokeShareSnapshot(shareId: string, accessToken?: string): Promise<void> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/share/${encodeURIComponent(shareId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
  });
  if (!res.ok) throw new Error("Failed to revoke share link");
}

export async function fetchShareSnapshot(token: string): Promise<{
  title: string;
  createdAt: string;
  messages: Array<{
    role: "user" | "assistant";
    content: string;
    createdAt: string;
    modelUsed?: string;
    sources?: Array<{ title: string; url: string; domain: string }>;
  }>;
}> {
  const res = await fetch(`${getApiBaseUrl()}/api/v1/share/${encodeURIComponent(token)}`);
  if (!res.ok) throw new Error("Shared conversation not found or revoked.");
  return res.json();
}
