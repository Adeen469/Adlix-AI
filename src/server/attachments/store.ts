import crypto from "node:crypto";
import { ADLIX_CONFIG } from "../../shared/config";
import { validateAttachmentMagicBytes } from "../security/ssrf";

export interface AttachmentRecord {
  id: string;
  userId: string;
  conversationId: string;
  objectPath: string;
  originalFilename: string;
  declaredMimeType: string;
  detectedMimeType?: string;
  sizeBytes: number;
  status: "pending_upload" | "validated" | "rejected" | "deleted";
  createdAt: string;
}

class LocalAttachmentStore {
  private records = new Map<string, AttachmentRecord>();

  init(params: {
    userId: string;
    conversationId: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  }): { ok: true; record: AttachmentRecord } | { ok: false; code: string; message: string } {
    const isImage = ADLIX_CONFIG.attachments.allowedImageMimes.includes(
      params.mimeType as (typeof ADLIX_CONFIG.attachments.allowedImageMimes)[number]
    );
    const isDoc = ADLIX_CONFIG.attachments.allowedDocumentMimes.includes(
      params.mimeType as (typeof ADLIX_CONFIG.attachments.allowedDocumentMimes)[number]
    );

    if (!isImage && !isDoc) {
      return { ok: false, code: "ATTACHMENT_INVALID", message: `Unsupported file type: ${params.mimeType}` };
    }

    const maxBytes = isImage
      ? ADLIX_CONFIG.attachments.maxImageBytes
      : ADLIX_CONFIG.attachments.maxDocumentBytes;

    if (params.sizeBytes <= 0 || params.sizeBytes > maxBytes) {
      return {
        ok: false,
        code: "ATTACHMENT_TOO_LARGE",
        message: `File exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
      };
    }

    const id = crypto.randomUUID();
    const safeExt = (params.filename.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
    const objectPath = `${params.userId}/${params.conversationId}/${id}.${safeExt}`;

    const record: AttachmentRecord = {
      id,
      userId: params.userId,
      conversationId: params.conversationId,
      objectPath,
      originalFilename: params.filename,
      declaredMimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
      status: "pending_upload",
      createdAt: new Date().toISOString(),
    };

    this.records.set(id, record);
    return { ok: true, record };
  }

  finalize(id: string, userId: string, bytes: Uint8Array): {
    ok: boolean;
    record?: AttachmentRecord;
    code?: string;
    message?: string;
  } {
    const record = this.records.get(id);
    if (!record || record.userId !== userId) {
      return { ok: false, code: "FORBIDDEN", message: "Attachment not found or unauthorized." };
    }

    const check = validateAttachmentMagicBytes(
      record.originalFilename,
      record.declaredMimeType,
      bytes
    );

    if (!check.valid) {
      record.status = "rejected";
      return { ok: false, code: "ATTACHMENT_INVALID", message: check.reason };
    }

    record.status = "validated";
    record.detectedMimeType = check.detectedMime;
    return { ok: true, record };
  }

  get(id: string, userId: string): AttachmentRecord | null {
    const record = this.records.get(id);
    if (!record || record.userId !== userId || record.status === "deleted") return null;
    return record;
  }

  remove(id: string, userId: string): boolean {
    const record = this.records.get(id);
    if (!record || record.userId !== userId) return false;
    record.status = "deleted";
    return true;
  }
}

export const localAttachmentStore = new LocalAttachmentStore();
