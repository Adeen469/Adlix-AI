import type { EntitlementTier, ModelCatalogItem } from "../../shared/contracts";

// Deprecated models strictly prohibited per Revision 2.0 Section 6.2
export const DEPRECATED_MODEL_IDS = new Set([
  "llama-3.1-8b-instant",
  "llama-3.3-70b-versatile",
  "qwen/qwen3.6-27b",
  "groq/compound",
  "groq/compound-mini",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-pro",
  "gemini-2.0-flash",
  "gemini-2.0-pro",
  "gemini-2.0-flash-thinking",
]);

export const VERIFIED_MODEL_REGISTRY: ModelCatalogItem[] = [
  {
    id: "auto",
    label: "Auto (Fastest Free)",
    provider: "groq",
    tier: "guest",
    contextWindow: 131072,
    maxOutputTokens: 4000,
    supportsImages: false,
    supportsTools: true,
    description: "Groq primary with automatic OpenRouter & Gemini fallback",
    available: true,
    verifiedAt: "2026-12-31T00:00:00.000Z",
  },
  {
    id: "openai/gpt-oss-20b",
    label: "GPT-OSS 20B (Groq)",
    provider: "groq",
    tier: "guest",
    contextWindow: 131072,
    maxOutputTokens: 4000,
    supportsImages: false,
    supportsTools: true,
    description: "Fast server-managed primary text model",
    available: true,
    verifiedAt: "2026-12-31T00:00:00.000Z",
  },
  {
    id: "openrouter/free",
    label: "OpenRouter Free Router",
    provider: "openrouter",
    tier: "guest",
    contextWindow: 65536,
    maxOutputTokens: 4000,
    supportsImages: false,
    supportsTools: false,
    description: "Dynamic zero-cost endpoint router",
    available: true,
    verifiedAt: "2026-12-31T00:00:00.000Z",
  },
  {
    id: "gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash Lite",
    provider: "gemini",
    tier: "guest",
    contextWindow: 1000000,
    maxOutputTokens: 4000,
    supportsImages: true,
    supportsTools: true,
    description: "Lightweight multimodal model via Gemini Interactions API",
    available: true,
    verifiedAt: "2026-12-31T00:00:00.000Z",
  },
  {
    id: "openai/gpt-oss-120b",
    label: "GPT-OSS 120B (Groq)",
    provider: "groq",
    tier: "free",
    contextWindow: 131072,
    maxOutputTokens: 4000,
    supportsImages: false,
    supportsTools: true,
    description: "Larger reasoning model (Signed-in Free)",
    available: true,
    verifiedAt: "2026-12-31T00:00:00.000Z",
  },
  {
    id: "qwen/qwen3.8-27b",
    label: "Qwen 3.8 27B (Groq)",
    provider: "groq",
    tier: "free",
    contextWindow: 131072,
    maxOutputTokens: 4000,
    supportsImages: false,
    supportsTools: true,
    description: "Multilingual & coding powerhouse (Signed-in Free)",
    available: true,
    verifiedAt: "2026-12-31T00:00:00.000Z",
  },
  {
    id: "gemini-helium",
    label: "Gemini Helium",
    provider: "gemini",
    tier: "free",
    contextWindow: 1000000,
    maxOutputTokens: 4000,
    supportsImages: true,
    supportsTools: true,
    description: "High-capability multimodal model (Signed-in Free)",
    available: true,
    verifiedAt: "2026-12-31T00:00:00.000Z",
  },
];

export function isModelAllowedForCaller(
  modelId: string,
  tier: EntitlementTier,
  hasValidByok: boolean
): { allowed: boolean; reason?: string; model?: ModelCatalogItem } {
  if (DEPRECATED_MODEL_IDS.has(modelId)) {
    return {
      allowed: false,
      reason: `Model "${modelId}" has been decommissioned and is not allowed.`,
    };
  }

  if (hasValidByok) {
    // Valid BYOK users can select any non-deprecated compatible model
    const known = VERIFIED_MODEL_REGISTRY.find((m) => m.id === modelId);
    return { allowed: true, model: known };
  }

  const entry = VERIFIED_MODEL_REGISTRY.find((m) => m.id === modelId);
  if (!entry || !entry.available) {
    return {
      allowed: false,
      reason: `Model "${modelId}" is not in the active verified allowlist.`,
    };
  }

  if (tier === "guest" && entry.tier !== "guest") {
    return {
      allowed: false,
      reason: `Sign in with a free Adlix account to use "${entry.label}".`,
    };
  }

  return { allowed: true, model: entry };
}

export function getVisibleModelsForTier(
  tier: EntitlementTier,
  dynamicOpenRouterFree: ModelCatalogItem[] = []
): ModelCatalogItem[] {
  const base = VERIFIED_MODEL_REGISTRY.map((item) => ({
    ...item,
    available: tier === "guest" ? item.tier === "guest" : true,
  }));
  return [...base, ...dynamicOpenRouterFree];
}
