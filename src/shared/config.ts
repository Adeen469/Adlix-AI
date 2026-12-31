export const ADLIX_CONFIG = {
  quota: {
    guestDailyMessageLimit: 5,
    guestWindowSeconds: 86400,
    freeTokenLimit: 25000,
    freeWindowSeconds: 18000, // 5 hours rolling
    maxInputTokensPerRequest: 16000,
    maxOutputTokensPerRequest: 4000,
  },
  tavily: {
    monthlySafetyCeiling: 900,
    searchDepth: "basic" as const,
    maxResults: 5,
  },
  attachments: {
    maxImageBytes: 10 * 1024 * 1024, // 10 MB
    maxDocumentBytes: 20 * 1024 * 1024, // 20 MB
    maxPerMessage: 5,
    allowedImageMimes: [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
    ] as const,
    allowedDocumentMimes: [
      "application/pdf",
      "text/plain",
      "text/markdown",
      "text/csv",
      "application/json",
    ] as const,
  },
  providerDailyCaps: {
    groq: { requests: 800, tokens: 160000 }, // 80% of 1000 RPD / 200K TPD
    openrouter: { requests: 40, tokens: 120000 }, // 80% of 50 RPD free ceiling
    gemini: { requests: 400, tokens: 180000 },
  },
} as const;

export const ALLOWED_ATTACHMENT_MIMES = [
  ...ADLIX_CONFIG.attachments.allowedImageMimes,
  ...ADLIX_CONFIG.attachments.allowedDocumentMimes,
] as const;
