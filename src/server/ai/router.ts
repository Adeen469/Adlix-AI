import { GoogleGenAI } from "@google/genai";
import { ADLIX_CONFIG } from "../../shared/config";
import type { ChatRequest, EntitlementTier, ProviderId } from "../../shared/contracts";
import { isModelAllowedForCaller } from "../models/registry";
import { parityQuotaLedger } from "../quota/engine";
import { validateExternalEndpointUrl } from "../security/ssrf";

export interface ProviderStreamResult {
  provider: ProviderId;
  modelUsed: string;
  inputTokens: number;
  outputTokens: number;
  otherBillableTokens: number;
  isEstimated: boolean;
  fullText: string;
}

export type ErrorClassification = "transient" | "permanent";

export class ProviderRouteError extends Error {
  code: string;
  status: number;
  classification: ErrorClassification;
  constructor(
    code: string,
    message: string,
    status: number,
    classification: ErrorClassification
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.classification = classification;
  }
}

// Per-provider circuit breaker state (opens for 45s after 3 consecutive transient failures)
const circuitBreakers = new Map<string, { failures: number; openUntilMs: number }>();

function isCircuitOpen(provider: string): boolean {
  const entry = circuitBreakers.get(provider);
  if (!entry) return false;
  if (Date.now() > entry.openUntilMs) {
    circuitBreakers.delete(provider);
    return false;
  }
  return entry.failures >= 3;
}

function recordCircuitFailure(provider: string): void {
  const entry = circuitBreakers.get(provider) ?? { failures: 0, openUntilMs: 0 };
  entry.failures += 1;
  if (entry.failures >= 3) {
    entry.openUntilMs = Date.now() + 45_000;
  }
  circuitBreakers.set(provider, entry);
}

function recordCircuitSuccess(provider: string): void {
  circuitBreakers.delete(provider);
}

export function classifyHttpStatus(status: number): ErrorClassification {
  if (status === 429 || status === 408 || status >= 500) {
    return "transient";
  }
  return "permanent";
}

function buildOpenAIMessages(req: ChatRequest, searchContext?: string) {
  const msgs: Array<{
    role: "system" | "user" | "assistant";
    content:
      | string
      | Array<
          | { type: "text"; text: string }
          | { type: "image_url"; image_url: { url: string } }
        >;
  }> = [];

  const systemParts: string[] = [];
  if (req.systemPrompt?.trim()) systemParts.push(req.systemPrompt.trim());
  if (searchContext?.trim()) systemParts.push(searchContext.trim());
  if (systemParts.length > 0) {
    msgs.push({ role: "system", content: systemParts.join("\n\n") });
  }

  for (const m of req.messages) {
    const attachmentTexts = (m.attachments ?? [])
      .filter((a) => a.extractedText)
      .map((a) => `[Attached file: ${a.name}]\n${a.extractedText}`)
      .join("\n\n");

    const combinedText = [m.content, attachmentTexts].filter(Boolean).join("\n\n");
    const imageUrls = (m.attachments ?? [])
      .filter((a) => a.mimeType.startsWith("image/") && a.dataUrl)
      .map((a) => a.dataUrl!);

    if (imageUrls.length > 0 && m.role === "user") {
      msgs.push({
        role: "user",
        content: [
          { type: "text", text: combinedText || "Please inspect the attached image." },
          ...imageUrls.map((url) => ({ type: "image_url" as const, image_url: { url } })),
        ],
      });
    } else {
      msgs.push({
        role: m.role,
        content: combinedText,
      });
    }
  }
  return msgs;
}

async function streamOpenAICompatible(opts: {
  provider: ProviderId;
  endpoint: string;
  apiKey: string;
  model: string;
  req: ChatRequest;
  searchContext?: string;
  onDelta: (text: string) => void;
  signal: AbortSignal;
  extraHeaders?: Record<string, string>;
}): Promise<ProviderStreamResult> {
  const maxTokens = Math.min(
    opts.req.maxOutputTokens ?? ADLIX_CONFIG.quota.maxOutputTokensPerRequest,
    ADLIX_CONFIG.quota.maxOutputTokensPerRequest
  );

  const response = await fetch(opts.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
      ...(opts.extraHeaders ?? {}),
    },
    body: JSON.stringify({
      model: opts.model,
      messages: buildOpenAIMessages(opts.req, opts.searchContext),
      max_tokens: maxTokens,
      stream: true,
      stream_options: { include_usage: true },
    }),
    signal: opts.signal,
  });

  if (!response.ok || !response.body) {
    const classification = classifyHttpStatus(response.status);
    throw new ProviderRouteError(
      classification === "transient" ? "PROVIDER_TRANSIENT" : "PROVIDER_REJECTED",
      `${opts.provider} returned HTTP ${response.status}`,
      response.status,
      classification
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  let actualModel = opts.model;
  let inputTokens = 0;
  let outputTokens = 0;
  let sawUsage = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload) as {
          model?: string;
          choices?: Array<{ delta?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        if (parsed.model) actualModel = parsed.model;
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          fullText += delta;
          opts.onDelta(delta);
        }
        if (parsed.usage) {
          inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
          outputTokens = parsed.usage.completion_tokens ?? outputTokens;
          sawUsage = true;
        }
      } catch {
        // Ignore partial SSE JSON chunks
      }
    }
  }

  const estimatedIn = Math.ceil(
    opts.req.messages.reduce((acc, m) => acc + m.content.length, 0) / 4
  );
  const estimatedOut = Math.ceil(fullText.length / 4);

  return {
    provider: opts.provider,
    modelUsed: actualModel,
    inputTokens: sawUsage ? inputTokens : estimatedIn,
    outputTokens: sawUsage ? outputTokens : estimatedOut,
    otherBillableTokens: 0,
    isEstimated: !sawUsage,
    fullText,
  };
}

async function streamGeminiInteractions(opts: {
  apiKey: string;
  model: string;
  req: ChatRequest;
  searchContext?: string;
  onDelta: (text: string) => void;
  signal: AbortSignal;
}): Promise<ProviderStreamResult> {
  const ai = new GoogleGenAI({
    apiKey: opts.apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });

  const systemParts: string[] = [];
  if (opts.req.systemPrompt?.trim()) systemParts.push(opts.req.systemPrompt.trim());
  if (opts.searchContext?.trim()) systemParts.push(opts.searchContext.trim());
  const systemInstruction = systemParts.join("\n\n") || undefined;

  const inputTurns = opts.req.messages.map((m) => {
    const contentBlocks: Array<
      | { type: "text"; text: string }
      | { type: "image"; mime_type: string; data: string }
    > = [];

    const attachmentTexts = (m.attachments ?? [])
      .filter((a) => a.extractedText)
      .map((a) => `[Attached file: ${a.name}]\n${a.extractedText}`)
      .join("\n\n");

    const text = [m.content, attachmentTexts].filter(Boolean).join("\n\n");
    if (text) {
      contentBlocks.push({ type: "text", text });
    }

    for (const att of m.attachments ?? []) {
      if (att.mimeType.startsWith("image/") && att.dataUrl) {
        const commaIdx = att.dataUrl.indexOf(",");
        if (commaIdx !== -1) {
          contentBlocks.push({
            type: "image",
            mime_type: att.mimeType,
            data: att.dataUrl.slice(commaIdx + 1),
          });
        }
      }
    }

    return {
      type: m.role === "assistant" ? ("model_output" as const) : ("user_input" as const),
      content: contentBlocks.length > 0 ? contentBlocks : [{ type: "text" as const, text: " " }],
    };
  });

  // Candidate resolution: try requested model, then verified Gemini fallback alias on 404 NOT_FOUND
  const candidates =
    opts.model === "gemini-3.1-flash-lite"
      ? ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-helium"]
      : [opts.model];

  let lastErr: unknown;
  for (const candidateModel of candidates) {
    try {
      const stream = await ai.interactions.create({
        model: candidateModel,
        input: inputTurns,
        system_instruction: systemInstruction,
        stream: true,
        store: false,
      });

      let fullText = "";
      let inputTokens = 0;
      let outputTokens = 0;
      let sawUsage = false;

      for await (const event of stream) {
        if (opts.signal.aborted) break;
        if (event.event_type === "step.delta" && event.delta.type === "text" && event.delta.text) {
          fullText += event.delta.text;
          opts.onDelta(event.delta.text);
        }
        if (event.event_type === "interaction.completed") {
          const usage = (event as { interaction?: { usage?: { total_input_tokens?: number; total_output_tokens?: number } } }).interaction?.usage;
          if (usage) {
            inputTokens = usage.total_input_tokens ?? inputTokens;
            outputTokens = usage.total_output_tokens ?? outputTokens;
            sawUsage = true;
          }
        }
      }

      const estimatedIn = Math.ceil(
        opts.req.messages.reduce((acc, m) => acc + m.content.length, 0) / 4
      );
      const estimatedOut = Math.ceil(fullText.length / 4);

      return {
        provider: "gemini",
        modelUsed: candidateModel,
        inputTokens: sawUsage ? inputTokens : estimatedIn,
        outputTokens: sawUsage ? outputTokens : estimatedOut,
        otherBillableTokens: 0,
        isEstimated: !sawUsage,
        fullText,
      };
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const status = (err as { status?: number })?.status ?? 500;
      if (status === 404 || msg.includes("NOT_FOUND")) {
        continue;
      }
      const classification = classifyHttpStatus(status);
      throw new ProviderRouteError(
        classification === "transient" ? "PROVIDER_TRANSIENT" : "PROVIDER_REJECTED",
        msg,
        status,
        classification
      );
    }
  }

  throw new ProviderRouteError(
    "MODEL_UNAVAILABLE",
    lastErr instanceof Error ? lastErr.message : "Gemini model unavailable.",
    404,
    "transient"
  );
}

export async function routeChatGeneration(opts: {
  req: ChatRequest;
  tier: EntitlementTier;
  searchContext?: string;
  onDelta: (text: string) => void;
  signal: AbortSignal;
}): Promise<ProviderStreamResult> {
  const { req, tier, searchContext, onDelta, signal } = opts;

  // 1. Strict BYOK path (never silently falls back to Adlix server keys)
  if (req.byok) {
    const { provider, apiKey, baseUrl, modelId } = req.byok;
    const chosenModel =
      modelId ||
      (req.modelId !== "auto" ? req.modelId : undefined) ||
      (provider === "groq"
        ? "openai/gpt-oss-20b"
        : provider === "openrouter"
          ? "openrouter/free"
          : provider === "gemini"
            ? "gemini-3.1-flash-lite"
            : "gpt-4o-mini");

    if (provider === "custom") {
      if (!baseUrl) {
        throw new ProviderRouteError("VALIDATION_ERROR", "Custom provider requires an HTTPS base URL.", 400, "permanent");
      }
      const check = validateExternalEndpointUrl(baseUrl);
      if (!check.valid || !check.normalized) {
        throw new ProviderRouteError("FORBIDDEN", check.reason ?? "Blocked custom endpoint URL.", 403, "permanent");
      }
      const cleanBase = check.normalized.replace(/\/+$/, "");
      const endpoint = cleanBase.endsWith("/chat/completions") ? cleanBase : `${cleanBase}/chat/completions`;
      return streamOpenAICompatible({
        provider: "custom",
        endpoint,
        apiKey,
        model: chosenModel,
        req,
        searchContext,
        onDelta,
        signal,
      });
    }

    if (provider === "groq") {
      return streamOpenAICompatible({
        provider: "groq",
        endpoint: "https://api.groq.com/openai/v1/chat/completions",
        apiKey,
        model: chosenModel,
        req,
        searchContext,
        onDelta,
        signal,
      });
    }

    if (provider === "openrouter") {
      return streamOpenAICompatible({
        provider: "openrouter",
        endpoint: "https://openrouter.ai/api/v1/chat/completions",
        apiKey,
        model: chosenModel,
        req,
        searchContext,
        onDelta,
        signal,
        extraHeaders: { "X-Title": "Adlix" },
      });
    }

    return streamGeminiInteractions({
      apiKey,
      model: chosenModel,
      req,
      searchContext,
      onDelta,
      signal,
    });
  }

  // 2. Server-managed path: validate allowlist and entitlement
  const entitlementCheck = isModelAllowedForCaller(req.modelId, tier, false);
  if (!entitlementCheck.allowed || !entitlementCheck.model) {
    throw new ProviderRouteError(
      "MODEL_NOT_ALLOWED",
      entitlementCheck.reason ?? "Selected model is not permitted.",
      403,
      "permanent"
    );
  }

  const groqKey = process.env.GROQ_API_KEY?.trim();
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();

  // Build ordered route attempts
  const attempts: Array<{ provider: "groq" | "openrouter" | "gemini"; model: string }> = [];
  if (req.modelId === "auto") {
    if (groqKey) attempts.push({ provider: "groq", model: "openai/gpt-oss-20b" });
    if (openRouterKey) attempts.push({ provider: "openrouter", model: "openrouter/free" });
    if (geminiKey) attempts.push({ provider: "gemini", model: "gemini-3.1-flash-lite" });
  } else {
    const selected = entitlementCheck.model;
    if (selected.provider === "groq" && groqKey) {
      attempts.push({ provider: "groq", model: selected.id });
    } else if (selected.provider === "openrouter" && openRouterKey) {
      attempts.push({ provider: "openrouter", model: selected.id });
    } else if (selected.provider === "gemini" && geminiKey) {
      attempts.push({ provider: "gemini", model: selected.id });
    }
  }

  if (attempts.length === 0) {
    throw new ProviderRouteError(
      "PROVIDERS_TEMPORARILY_UNAVAILABLE",
      "No server-managed AI provider keys are currently configured for this model.",
      503,
      "permanent"
    );
  }

  let lastError: ProviderRouteError | null = null;

  for (const attempt of attempts) {
    if (signal.aborted) break;
    if (isCircuitOpen(attempt.provider) || !parityQuotaLedger.isProviderWithinDailyBudget(attempt.provider)) {
      continue;
    }

    try {
      let result: ProviderStreamResult;
      if (attempt.provider === "groq" && groqKey) {
        result = await streamOpenAICompatible({
          provider: "groq",
          endpoint: "https://api.groq.com/openai/v1/chat/completions",
          apiKey: groqKey,
          model: attempt.model,
          req,
          searchContext,
          onDelta,
          signal,
        });
      } else if (attempt.provider === "openrouter" && openRouterKey) {
        result = await streamOpenAICompatible({
          provider: "openrouter",
          endpoint: "https://openrouter.ai/api/v1/chat/completions",
          apiKey: openRouterKey,
          model: attempt.model,
          req,
          searchContext,
          onDelta,
          signal,
          extraHeaders: { "X-Title": "Adlix" },
        });
      } else if (attempt.provider === "gemini" && geminiKey) {
        result = await streamGeminiInteractions({
          apiKey: geminiKey,
          model: attempt.model,
          req,
          searchContext,
          onDelta,
          signal,
        });
      } else {
        continue;
      }

      recordCircuitSuccess(attempt.provider);
      parityQuotaLedger.recordProviderUsage(
        attempt.provider,
        result.inputTokens + result.outputTokens + result.otherBillableTokens
      );
      return result;
    } catch (err) {
      const routeErr =
        err instanceof ProviderRouteError
          ? err
          : new ProviderRouteError("PROVIDER_TRANSIENT", String(err), 502, "transient");
      lastError = routeErr;
      if (routeErr.classification === "permanent") {
        throw routeErr;
      }
      recordCircuitFailure(attempt.provider);
    }
  }

  throw (
    lastError ??
    new ProviderRouteError(
      "PROVIDERS_TEMPORARILY_UNAVAILABLE",
      "All free AI providers are temporarily unavailable or at capacity. Please try again shortly or use your own API key.",
      503,
      "transient"
    )
  );
}
