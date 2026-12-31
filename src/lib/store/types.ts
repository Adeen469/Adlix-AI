import type { SearchSource } from "../../shared/contracts";

export type ThemePreference = "dark" | "light" | "system";

export interface LocalAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  extractedText?: string;
  dataUrl?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  parentId: string | null;
  role: "user" | "assistant";
  content: string;
  attachments?: LocalAttachment[];
  sources?: SearchSource[];
  searchError?: string;
  providerUsed?: string;
  modelUsed?: string;
  isEstimated?: boolean;
  reaction?: "like" | "dislike" | null;
  createdAt: string;
}

export interface FolderProject {
  id: string;
  name: string;
  color: string;
  systemPrompt: string;
  createdAt: string;
}

export interface CanvasVersion {
  version: number;
  content: string;
  updatedAt: string;
}

export interface CanvasDoc {
  id: string;
  conversationId: string;
  title: string;
  docType: "markdown" | "code";
  language: string;
  content: string;
  version: number;
  versions: CanvasVersion[];
  updatedAt: string;
}

export interface MemoryItem {
  id: string;
  content: string;
  sourceConversationId?: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  folderId: string | null;
  modelId: string;
  isPinned: boolean;
  isArchived: boolean;
  activeBranchByParent: Record<string, string>;
  messages: ChatMessage[];
  canvas?: CanvasDoc | null;
  shareId?: string;
  shareToken?: string;
  lastMessageAt: string;
  createdAt: string;
}

export interface UserPreferences {
  theme: ThemePreference;
  defaultModel: string;
  customInstructions: string;
  memoryEnabled: boolean;
}
