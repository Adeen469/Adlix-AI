import crypto from "node:crypto";

export interface PublicShareMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  modelUsed?: string;
  sources?: Array<{ title: string; url: string; domain: string }>;
}

export interface StoredShareRecord {
  id: string;
  tokenHash: string;
  userId: string;
  conversationId: string;
  title: string;
  messages: PublicShareMessage[];
  isActive: boolean;
  createdAt: string;
}

class LocalShareStore {
  private byId = new Map<string, StoredShareRecord>();
  private byHash = new Map<string, StoredShareRecord>();

  hashToken(rawToken: string): string {
    return crypto.createHash("sha256").update(rawToken).digest("hex");
  }

  create(params: {
    userId: string;
    conversationId: string;
    title: string;
    messages: PublicShareMessage[];
  }): { id: string; token: string; createdAt: string } {
    // 256-bit high-entropy share token
    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = this.hashToken(token);
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    const record: StoredShareRecord = {
      id,
      tokenHash,
      userId: params.userId,
      conversationId: params.conversationId,
      title: params.title,
      messages: params.messages,
      isActive: true,
      createdAt,
    };

    this.byId.set(id, record);
    this.byHash.set(tokenHash, record);
    return { id, token, createdAt };
  }

  getPublicProjection(rawToken: string): {
    title: string;
    createdAt: string;
    messages: PublicShareMessage[];
  } | null {
    const tokenHash = this.hashToken(rawToken);
    const record = this.byHash.get(tokenHash);
    if (!record || !record.isActive) return null;

    // Strict projection: never return userId, conversationId, or internal metadata
    return {
      title: record.title,
      createdAt: record.createdAt,
      messages: record.messages,
    };
  }

  revoke(shareId: string, userId: string): boolean {
    const record = this.byId.get(shareId);
    if (!record || record.userId !== userId) return false;
    record.isActive = false;
    return true;
  }
}

export const localShareStore = new LocalShareStore();
