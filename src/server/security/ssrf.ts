import { ALLOWED_ATTACHMENT_MIMES } from "../../shared/config";

const PRIVATE_IP_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^169\.254\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
];

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "0.0.0.0",
  "::1",
  "[::1]",
  "metadata.google.internal",
  "metadata",
]);

export function validateExternalEndpointUrl(rawUrl: string): {
  valid: boolean;
  reason?: string;
  normalized?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "Invalid URL format." };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "Custom provider URL must use HTTPS." };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: "Credentials inside URLs are not permitted." };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    return { valid: false, reason: "Private or loopback hostnames are blocked." };
  }

  for (const pattern of PRIVATE_IP_PATTERNS) {
    if (pattern.test(host)) {
      return { valid: false, reason: "Private IPv4 ranges are blocked." };
    }
  }

  // Block IPv6 ULA / loopback / link-local literals
  const strippedV6 = host.replace(/^\[|\]$/g, "");
  if (
    strippedV6 === "::1" ||
    strippedV6.startsWith("fc") ||
    strippedV6.startsWith("fd") ||
    strippedV6.startsWith("fe80:")
  ) {
    return { valid: false, reason: "Private IPv6 ranges are blocked." };
  }

  return { valid: true, normalized: parsed.toString() };
}

const EXTENSION_TO_MIME: Record<string, string[]> = {
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
  webp: ["image/webp"],
  gif: ["image/gif"],
  pdf: ["application/pdf"],
  txt: ["text/plain"],
  md: ["text/markdown", "text/plain"],
  csv: ["text/csv", "text/plain"],
  json: ["application/json", "text/plain"],
};

export function validateAttachmentMagicBytes(
  filename: string,
  declaredMime: string,
  bytes: Uint8Array
): { valid: boolean; detectedMime?: string; safeExtension?: string; reason?: string } {
  if (bytes.byteLength === 0) {
    return { valid: false, reason: "Empty files are not allowed." };
  }

  if (!ALLOWED_ATTACHMENT_MIMES.includes(declaredMime as (typeof ALLOWED_ATTACHMENT_MIMES)[number])) {
    return { valid: false, reason: `Unsupported file type: ${declaredMime}` };
  }

  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const allowedForExt = EXTENSION_TO_MIME[ext];
  if (!allowedForExt || !allowedForExt.includes(declaredMime)) {
    return { valid: false, reason: "File extension does not match declared MIME type." };
  }

  // Binary signature verification
  if (declaredMime === "image/jpeg") {
    if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
      return { valid: false, reason: "Invalid JPEG file signature." };
    }
    return { valid: true, detectedMime: "image/jpeg", safeExtension: "jpg" };
  }

  if (declaredMime === "image/png") {
    const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 8 || !pngSig.every((b, idx) => bytes[idx] === b)) {
      return { valid: false, reason: "Invalid PNG file signature." };
    }
    return { valid: true, detectedMime: "image/png", safeExtension: "png" };
  }

  if (declaredMime === "image/gif") {
    const head = new TextDecoder().decode(bytes.slice(0, 6));
    if (head !== "GIF87a" && head !== "GIF89a") {
      return { valid: false, reason: "Invalid GIF file signature." };
    }
    return { valid: true, detectedMime: "image/gif", safeExtension: "gif" };
  }

  if (declaredMime === "image/webp") {
    const riff = new TextDecoder().decode(bytes.slice(0, 4));
    const webp = new TextDecoder().decode(bytes.slice(8, 12));
    if (bytes.length < 12 || riff !== "RIFF" || webp !== "WEBP") {
      return { valid: false, reason: "Invalid WebP file signature." };
    }
    return { valid: true, detectedMime: "image/webp", safeExtension: "webp" };
  }

  if (declaredMime === "application/pdf") {
    const head = new TextDecoder().decode(bytes.slice(0, 5));
    if (head !== "%PDF-") {
      return { valid: false, reason: "Invalid PDF file signature." };
    }
    return { valid: true, detectedMime: "application/pdf", safeExtension: "pdf" };
  }

  // Text formats: reject null bytes and executable signatures (MZ, ELF, Mach-O, HTML/script tags)
  const sample = bytes.slice(0, Math.min(bytes.length, 4096));
  if (sample.includes(0x00)) {
    return { valid: false, reason: "Binary content detected inside text file." };
  }
  const textSample = new TextDecoder("utf-8", { fatal: false }).decode(sample).trimStart().toLowerCase();
  if (textSample.startsWith("<!doctype html") || textSample.startsWith("<html") || textSample.startsWith("<svg") || textSample.startsWith("<script")) {
    return { valid: false, reason: "HTML/SVG documents are blocked for security." };
  }

  return { valid: true, detectedMime: declaredMime, safeExtension: ext };
}
