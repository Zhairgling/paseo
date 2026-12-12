const NOTIFICATION_PREVIEW_LIMIT = 220;

export type AgentAttentionReason = "finished" | "error" | "permission";

export interface AgentAttentionNotificationData {
  [key: string]: unknown;
  serverId: string;
  workspaceId?: string;
  agentId: string;
  reason: AgentAttentionReason;
}

export interface AgentAttentionNotificationPayload {
  title: string;
  body: string;
  data: AgentAttentionNotificationData;
}

interface BuildAgentAttentionNotificationPayloadInput {
  reason: AgentAttentionReason;
  serverId: string;
  workspaceId: string;
  agentId: string;
  agentTitle?: string | null;
  workspaceName?: string | null;
  errorMessage?: string | null;
  assistantMessage?: string | null;
  permissionRequest?: NotificationPermissionRequest | null;
}

export interface NotificationPermissionRequest {
  id: string;
  provider: string;
  name: string;
  kind: "tool" | "plan" | "question" | "mode" | "other";
  title?: string;
  description?: string;
  input?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export type AssistantTimelineItem =
  | { type: "assistant_message"; text: string }
  | { type: string; text?: string };

const normalizeNotificationText = (text: string): string => text.replace(/\s+/g, " ").trim();

const truncateNotificationText = (text: string, limit: number): string => {
  if (text.length <= limit) {
    return text;
  }
  const trimmed = text.slice(0, Math.max(0, limit - 3)).trimEnd();
  return trimmed.length > 0 ? `${trimmed}...` : text.slice(0, limit);
};

const stripMarkdownToText = (markdown: string): string => {
  let text = markdown.replace(/\r\n/g, "\n");

  // Strip fenced code markers but keep the code content itself.
  text = text.replace(/^\s*```[^\n]*$/gm, "");
  text = text.replace(/^\s*~~~[^\n]*$/gm, "");

  // Structural prefixes.
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, "");
  text = text.replace(/^\s{0,3}>+\s?/gm, "");
  text = text.replace(/^\s{0,3}(?:[*+-]|\d+\.)\s+/gm, "");
  text = text.replace(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, "");

  // Inline markdown markers.
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/__([^_]+)__/g, "$1");
  text = text.replace(/\*([^*\n]+)\*/g, "$1");
  // Keep underscores between word characters, even inside emphasis.
  text = text.replace(
    /(?<![\p{L}\p{N}_])_((?:[^_\n]|(?<=[\p{L}\p{N}])_+(?=[\p{L}\p{N}]))+)_(?![\p{L}\p{N}_])/gu,
    "$1",
  );
  text = text.replace(/~~([^~]+)~~/g, "$1");

  // Keep link brackets in place until emphasis inside labels has been removed.
  text = text.replace(/!\[([^\]]*)\]\((?:[^()\\]|\\.)*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\((?:[^()\\]|\\.)*\)/g, "$1");

  // Angle-bracketed URL autolinks.
  text = text.replace(/<([^>\n]+)>/g, "$1");

  return text;
};

const buildNotificationPreview = (text: string | null | undefined): string | null => {
  if (!text) {
    return null;
  }

  const normalized = normalizeNotificationText(stripMarkdownToText(text));
  if (!normalized) {
    return null;
  }

  return truncateNotificationText(normalized, NOTIFICATION_PREVIEW_LIMIT);
};

const safeStringify = (value: unknown): string | null => {
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
};

const extractQuestionDetails = (request: NotificationPermissionRequest): string | null => {
  const isQuestion = request.kind === "question" || /ask_?user_?question/i.test(request.name ?? "");
  if (!isQuestion) {
    return null;
  }

  const input = request.input;
  if (input && Array.isArray(input.questions) && input.questions.length > 0) {
    const first = input.questions[0] as {
      question?: unknown;
      options?: Array<{ label?: unknown }>;
    };
    const qText = typeof first?.question === "string" ? first.question.trim() : "";
    if (qText) {
      const prefix = input.questions.length > 1 ? `[1/${input.questions.length}] ` : "";
      const labels = Array.isArray(first.options)
        ? first.options
            .map((o) => (typeof o?.label === "string" ? o.label.trim() : ""))
            .filter(Boolean)
            .slice(0, 3)
        : [];
      const suffix = labels.length > 0 ? ` (${labels.join(" · ")})` : "";
      return `${prefix}${qText}${suffix}`;
    }
  }

  if (input && typeof input.question === "string" && input.question.trim()) {
    return input.question.trim();
  }

  return request.description?.trim() || request.title?.trim() || "Question de l'agent";
};

const buildPermissionDetails = (
  request: NotificationPermissionRequest | null | undefined,
): string | null => {
  if (!request) {
    return null;
  }

  const questionDetails = extractQuestionDetails(request);
  if (questionDetails) {
    return questionDetails;
  }

  const title = request.title?.trim();
  const description = request.description?.trim();
  const details: string[] = [];

  if (title) {
    details.push(title);
  } else if (description && request.input) {
    const inputPreview = safeStringify(request.input);
    if (inputPreview) {
      details.push(inputPreview);
    }
  }
  if (description && description !== title) {
    details.push(description);
  }
  if (details.length > 0) {
    return details.join(" - ");
  }

  const inputPreview = request.input ? safeStringify(request.input) : null;
  if (inputPreview) {
    return inputPreview;
  }

  const metadataPreview = request.metadata ? safeStringify(request.metadata) : null;
  if (metadataPreview) {
    return metadataPreview;
  }

  return request.name?.trim() || request.kind;
};

export function findLatestAssistantMessageFromTimeline(
  timeline: readonly AssistantTimelineItem[],
): string | null {
  // Providers may stream assistant content in consecutive chunks.
  const chunks: string[] = [];
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const item = timeline[i];
    if (item.type !== "assistant_message" || typeof item.text !== "string") {
      if (chunks.length > 0) {
        break;
      }
      continue;
    }
    chunks.push(item.text);
  }

  if (chunks.length === 0) {
    return null;
  }

  return chunks.toReversed().join("");
}

export function findLatestPermissionRequest(
  pendingPermissions: ReadonlyMap<string, NotificationPermissionRequest>,
): NotificationPermissionRequest | null {
  let latest: NotificationPermissionRequest | null = null;
  for (const request of pendingPermissions.values()) {
    latest = request;
  }
  return latest;
}

function resolveReasonTag(
  reason: AgentAttentionReason,
  permissionRequest?: NotificationPermissionRequest | null,
): string {
  if (reason === "permission") {
    if (
      permissionRequest?.kind === "question" ||
      /ask_?user_?question/i.test(permissionRequest?.name ?? "")
    ) {
      return "Question";
    }
    return "Permission";
  }
  if (reason === "error") return "Erreur";
  return "Terminé";
}

function resolveCleanAgentLabel(
  rawAgent: string | null,
  rawWorkspace: string | null,
): string | null {
  if (rawAgent && !/^(?:ajucode|paseo)$/i.test(rawAgent)) {
    return rawAgent;
  }
  return rawWorkspace ? `Session ${rawWorkspace}` : null;
}

function resolveAttentionSubject(
  input: BuildAgentAttentionNotificationPayloadInput,
): string | null {
  const rawWorkspace = input.workspaceName?.trim() || null;
  const cleanAgent = resolveCleanAgentLabel(input.agentTitle?.trim() || null, rawWorkspace);
  if (!cleanAgent) return rawWorkspace;
  if (rawWorkspace && cleanAgent !== rawWorkspace && !cleanAgent.endsWith(rawWorkspace)) {
    return `${cleanAgent} (${rawWorkspace})`;
  }
  return cleanAgent;
}

function resolveAgentAttentionTitle(input: BuildAgentAttentionNotificationPayloadInput): string {
  const subject = resolveAttentionSubject(input);
  if (subject) {
    return `${subject} · ${resolveReasonTag(input.reason, input.permissionRequest)}`;
  }

  if (input.reason === "permission") {
    const isQuestion =
      input.permissionRequest?.kind === "question" ||
      /ask_?user_?question/i.test(input.permissionRequest?.name ?? "");
    return isQuestion ? "Agent has a question" : "Agent needs permission";
  }
  if (input.reason === "error") return "Agent needs attention";
  return "Agent finished";
}

function resolveAgentAttentionPreview(
  input: BuildAgentAttentionNotificationPayloadInput,
): string | null {
  if (input.reason === "finished") {
    return buildNotificationPreview(input.assistantMessage);
  }
  if (input.reason === "permission") {
    return buildNotificationPreview(buildPermissionDetails(input.permissionRequest));
  }
  if (input.reason === "error" && input.errorMessage?.trim()) {
    return buildNotificationPreview(input.errorMessage);
  }
  return null;
}

function resolveAgentAttentionFallbackBody(reason: AgentAttentionReason): string {
  if (reason === "permission") return "Permission requested.";
  if (reason === "error") return "Encountered an error.";
  return "Finished working.";
}

export function buildAgentAttentionNotificationPayload(
  input: BuildAgentAttentionNotificationPayloadInput,
): AgentAttentionNotificationPayload {
  const title = resolveAgentAttentionTitle(input);
  const preview = resolveAgentAttentionPreview(input);
  const body = preview ?? resolveAgentAttentionFallbackBody(input.reason);

  return {
    title,
    body,
    data: {
      serverId: input.serverId,
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      reason: input.reason,
    },
  };
}
