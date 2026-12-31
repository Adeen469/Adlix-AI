import { z } from "zod";

export type ProviderId = "groq" | "openrouter" | "gemini" | "custom";
export type EntitlementTier = "guest" | "free" | "byok";

export type ErrorCode =
  | "AUTH_REQUIRED"
  | "AUTH_INVALID"
  | "FORBIDDEN"
  | "QUOTA_EXCEEDED"
  | "GUEST_DAILY_LIMIT_REACHED"
  | "MODEL_NOT_ALLOWED"
  | "MODEL_UNAVAILABLE"
  | "PROVIDERS_TEMPORARILY_UNAVAILABLE"
  | "SEARCH_UNAVAILABLE"
  | "SEARCH_BUDGET_EXHAUSTED"
  | "ATTACHMENT_INVALID"
  | "ATTACHMENT_TOO_LARGE"
  | "ATTACHMENT_NOT_READY"
  | "RATE_LIMITED"
  | "REQUEST_TOO_LARGE"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "INTERNAL_ERROR";

export interface SearchSource {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedAt?: string;
  provider: "tavily";
  retrievedAt: string;
}

export interface UsageSummary {
  plan: "guest" | "free";
  quota: {
    limit: number;
    used: number;
    reserved: number;
    remaining: number;
    unit: "messages" | "tokens";
    windowEndsAt: string;
  };
  search: {
    monthlyUsed: number;
    monthlyCeiling: number;
    remaining: number;
  };
  accuracy: "provider-reported" | "estimated" | "server-enforced";
}

export interface ModelCatalogItem {
  id: string;
  label: string;
  provider: ProviderId;
  tier: "guest" | "free" | "byok";
  contextWindow: number;
  maxOutputTokens: number;
  supportsImages: boolean;
  supportsTools: boolean;
  description: string;
  available: boolean;
  verifiedAt: string;
}

export const AttachmentRefSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(128),
  sizeBytes: z.number().int().positive(),
  extractedText: z.string().max(40000).optional(),
  dataUrl: z.string().max(6_000_000).optional(),
});

export const ChatMessageInputSchema = z.object({
  role: z.enum(["user", "assistant", "system"]),
  content: z.string().max(32000),
  attachments: z.array(AttachmentRefSchema).max(5).optional(),
});

export const ByokConfigSchema = z.object({
  provider: z.enum(["groq", "openrouter", "gemini", "custom"]),
  apiKey: z.string().min(4).max(512),
  baseUrl: z.string().url().max(512).optional(),
  modelId: z.string().min(1).max(160).optional(),
});

export const ChatRequestSchema = z.object({
  requestId: z.string().min(8).max(128),
  conversationId: z.string().min(1).max(128).optional(),
  modelId: z.string().min(1).max(160).default("auto"),
  messages: z.array(ChatMessageInputSchema).min(1).max(60),
  systemPrompt: z.string().max(6000).optional(),
  webSearch: z.boolean().default(false),
  maxOutputTokens: z.number().int().min(64).max(4000).optional(),
  byok: ByokConfigSchema.optional(),
});

export type ChatRequest = z.infer<typeof ChatRequestSchema>;

export const SearchRequestSchema = z.object({
  query: z.string().trim().min(2).max(400),
  topic: z.enum(["general", "news"]).default("general"),
});

export const AttachmentInitSchema = z.object({
  conversationId: z.string().min(1).max(128),
  filename: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(128),
  sizeBytes: z.number().int().positive(),
});

export const ShareCreateSchema = z.object({
  conversationId: z.string().min(1).max(128),
  title: z.string().min(1).max(200),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(64000),
        createdAt: z.string(),
        modelUsed: z.string().optional(),
        sources: z
          .array(
            z.object({
              title: z.string(),
              url: z.string().url(),
              domain: z.string(),
            })
          )
          .optional(),
      })
    )
    .min(1)
    .max(200),
});
