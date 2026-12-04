import type { StatusBadgeVariant } from "@/components/ui/status-badge";
import type { Lfm3ToolLogEntry, Lfm3VoiceState } from "./lfm3-voice-client";

type StatusInput = Pick<
  Lfm3VoiceState,
  "connectionState" | "userSpeaking" | "isGenerating" | "handsFree"
>;

export interface Lfm3StatusSummary {
  label: string;
  variant: StatusBadgeVariant;
}

/** One line for the assistant: what it is doing right now, from the user's point of view. */
export function summarizeLfm3Status(state: StatusInput): Lfm3StatusSummary {
  if (state.connectionState === "connecting") return { label: "Connexion…", variant: "warning" };
  if (state.connectionState === "error")
    return { label: "Assistant injoignable", variant: "error" };
  if (state.connectionState === "disconnected") return { label: "Déconnecté", variant: "muted" };
  if (state.userSpeaking) return { label: "Je t'écoute…", variant: "success" };
  if (state.isGenerating) return { label: "Je réponds…", variant: "success" };
  if (state.handsFree) return { label: "Micro ouvert", variant: "success" };
  return { label: "Micro coupé", variant: "muted" };
}

/** The card and the Assistant button treat a pending or failed connection as a live assistant. */
export function isLfm3AssistantActive(state: Pick<Lfm3VoiceState, "connectionState">): boolean {
  return state.connectionState !== "disconnected";
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sessionTitle(output: Record<string, unknown>): string {
  const session = output.session;
  if (!session || typeof session !== "object") return "";
  const record = session as Record<string, unknown>;
  return text(record.title) || text(record.folder);
}

function withTitle(label: string, title: string): string {
  return title ? `${label} : ${title}` : label;
}

const MAX_TOOL_LINE = 90;

function clip(line: string): string {
  return line.length > MAX_TOOL_LINE ? `${line.slice(0, MAX_TOOL_LINE - 1)}…` : line;
}

const FIXED_TOOL_LABELS: Record<string, string> = {
  stop_speech: "Lecture coupée",
  read_aloud: "Dernier message lu",
  show_image: "Image affichée",
  draft: "Brouillon écrit",
  submit_draft: "Brouillon envoyé",
  brainstorm_or_reply: "Réponse libre",
};

function describeListedSessions(output: Record<string, unknown>): string {
  const count = typeof output.count === "number" ? output.count : null;
  if (count === null) return "Sessions listées";
  return count > 1 ? `${count} sessions listées` : `${count} session listée`;
}

function describeSuccess(entry: Lfm3ToolLogEntry): string {
  const { output, arguments: args } = entry;
  const title = sessionTitle(output);
  switch (entry.name) {
    case "switch_session":
      return withTitle("Session ouverte", title);
    case "send":
    case "send_message":
      return title ? `Message envoyé à ${title}` : "Message envoyé";
    case "interrupt_session":
      return output.stopped === "agent" ? withTitle("Agent arrêté", title) : "Lecture coupée";
    case "list_sessions":
      return describeListedSessions(output);
    case "summarize_session":
      return withTitle("Session résumée", title);
    case "read_markdown":
      return withTitle("Document lu", text(output.file));
    case "scroll":
      return ["up", "top"].includes(text(args.direction))
        ? "Défilement vers le haut"
        : "Défilement vers le bas";
    case "point_on_screen":
      return withTitle("Montré", text(output.target));
    default:
      return FIXED_TOOL_LABELS[entry.name] ?? entry.name;
  }
}

/** The last tool the assistant ran, in plain words (« Session ouverte : Montre »). */
export function describeLfm3Tool(entry: Lfm3ToolLogEntry): string {
  if (entry.output.ok === false) {
    const error = text(entry.output.error);
    return clip(error ? `Échec : ${error}` : `Échec : ${entry.name}`);
  }
  return clip(describeSuccess(entry));
}

/**
 * The floating pill only shows where nothing else controls the assistant: the Team panel has the
 * full controls, and a conversation's composer has the assistant card.
 */
export function shouldShowLfm3Indicator(pathname: string, composerHasCard: boolean): boolean {
  if (pathname.startsWith("/team")) return false;
  if (!composerHasCard) return true;
  return !(
    pathname.includes("/workspace/") ||
    pathname.includes("/agent/") ||
    pathname === "/new" ||
    pathname.startsWith("/new/")
  );
}

function toolResult(out: Record<string, unknown>): string {
  if (out.ok === false) return `échec : ${text(out.error) || "?"}`;
  if (out.needs_confirmation) return "attend ta confirmation";
  return "ok";
}

/**
 * The raw call, to see what the model actually did (Julien, 03/12) :
 * `switch_session(session="montre") → ok` / `… → échec : Aucune session…`.
 */
export function describeLfm3ToolCall(entry: Lfm3ToolLogEntry): string {
  const args = Object.entries(entry.arguments ?? {})
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join(", ");
  const line = `${entry.name}(${args}) → ${toolResult(entry.output ?? {})}`;
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}
