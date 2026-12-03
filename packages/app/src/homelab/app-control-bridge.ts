import { isReadAloudActive, startReadAloud, stopReadAloud } from "@/utils/read-aloud";
import type { UsageEventSource } from "./api";
import { trackUsageEvent } from "./usage-stats";

export interface ComposerControlHandle {
  getText: () => string;
  setText: (text: string, mode?: "replace" | "append") => void;
  clear: () => void;
  submit: () => Promise<void> | void;
  canSubmit: () => boolean;
}

export interface NavigationControlHandle {
  navigateToPath: (path: string) => void;
  /** Opens the agent's tab in its workspace (navigateToAgent), not a list. */
  openAgent: (input: { serverId: string; agentId: string }) => void;
}

export interface TeamTabControlHandle {
  switchTab: (tab: string) => void;
}

export type ScrollPositionTag = "top" | "middle" | "bottom";
export type ScrollDirection = "up" | "down" | "top" | "bottom";

export interface ScrollControlHandle {
  scroll: (direction: ScrollDirection) => void;
  getPosition: () => ScrollPositionTag;
}

export interface MediaControlHandle {
  hasImage: () => boolean;
  getImageLabel: () => string | null;
  showImage: () => boolean;
}

export interface Lfm3ControlHandle {
  connect: (options?: { handsFree?: boolean }) => void;
  disconnect: () => void;
  sendText: (text: string) => void;
  cancel: () => void;
  /** Test hook: a 16 kHz mono PCM16 clip (base64) sent as if the microphone had heard it. */
  sendAudio: (pcm16kBase64: string, more: boolean) => void;
  /** Test hook: the voice client state (last reply, tool calls, timings). */
  getState: () => Record<string, unknown>;
}

export interface RecentContextMessage {
  role: "user" | "assistant";
  text: string;
}

export interface AssistantMessageSummary {
  id: string;
  text: string;
  agentId?: string;
}

export interface AppUiSnapshot {
  pathname: string;
  screen: string;
  activeServerId: string | null;
  activeAgentId: string | null;
  activeSessionTitle: string | null;
  activeWorkspaceId: string | null;
  recentMessages: RecentContextMessage[];
  scrollPosition: ScrollPositionTag;
  visibleMedia: {
    hasImage: boolean;
    imageLabel: string | null;
  };
  composerDraft: string;
  composer: {
    attached: boolean;
    text: string;
    canSubmit: boolean;
  };
  lastAssistantMessage: {
    id: string;
    textPreview: string;
    fullLength: number;
  } | null;
  availableActions: string[];
  updatedAt: number;
}

let activeComposer: ComposerControlHandle | null = null;
let activeNavigation: NavigationControlHandle | null = null;
let activeTeamTab: TeamTabControlHandle | null = null;
let activeScroll: ScrollControlHandle | null = null;
let activeMedia: MediaControlHandle | null = null;
let activeLfm3: Lfm3ControlHandle | null = null;
let lastAssistantMsg: AssistantMessageSummary | null = null;
let recentContextMessages: RecentContextMessage[] = [];

const uiMeta = {
  pathname: "/",
  screen: "home",
  activeServerId: null as string | null,
  activeAgentId: null as string | null,
  activeSessionTitle: null as string | null,
  activeWorkspaceId: null as string | null,
};

const snapshotListeners = new Set<() => void>();
let cachedSnapshot: AppUiSnapshot | null = null;

function notifySnapshotListeners(): void {
  cachedSnapshot = null;
  for (const listener of snapshotListeners) {
    listener();
  }
}

export function subscribeAppUiSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

export function updateAppUiLocation(next: {
  pathname: string;
  screen: string;
  activeServerId?: string | null;
  activeAgentId?: string | null;
  activeSessionTitle?: string | null;
  activeWorkspaceId?: string | null;
}): void {
  const prevAgent = uiMeta.activeAgentId;
  uiMeta.pathname = next.pathname;
  uiMeta.screen = next.screen;
  if (next.activeServerId !== undefined) uiMeta.activeServerId = next.activeServerId;
  if (next.activeAgentId !== undefined) uiMeta.activeAgentId = next.activeAgentId;
  if (next.activeSessionTitle !== undefined) uiMeta.activeSessionTitle = next.activeSessionTitle;
  if (next.activeWorkspaceId !== undefined) uiMeta.activeWorkspaceId = next.activeWorkspaceId;
  if (next.activeAgentId && next.activeAgentId !== prevAgent) {
    trackUsageEvent("session.switch", {
      screen: next.screen,
      source: "user",
      meta: { from: prevAgent ?? "none", to: next.activeAgentId },
    });
  }
  notifySnapshotListeners();
}

/**
 * The agent whose tab the focused workspace shows. Reported by the workspace screen; a screen
 * that loses focus clears only its own agent, so a newer report is never erased.
 */
export function updateAppUiDisplayedAgent(next: {
  serverId: string;
  agentId: string | null;
  title?: string | null;
  previousAgentId?: string | null;
}): void {
  if (next.agentId === null) {
    if (uiMeta.activeAgentId !== next.previousAgentId) return;
    uiMeta.activeAgentId = null;
    uiMeta.activeSessionTitle = null;
    notifySnapshotListeners();
    return;
  }
  if (
    uiMeta.activeAgentId === next.agentId &&
    uiMeta.activeServerId === next.serverId &&
    uiMeta.activeSessionTitle === (next.title ?? null)
  ) {
    return;
  }
  updateAppUiLocation({
    pathname: uiMeta.pathname,
    screen: uiMeta.screen,
    activeServerId: next.serverId,
    activeAgentId: next.agentId,
    activeSessionTitle: next.title ?? null,
  });
}

/** The whole text of the agent's last message on screen, for the voice assistant to read it. */
export function getLastAssistantMessageText(): string | null {
  return lastAssistantMsg?.text ?? null;
}

export function updateRecentContextMessages(messages: RecentContextMessage[]): void {
  recentContextMessages = messages.slice(-3).map((m) => ({
    role: m.role,
    text: m.text.slice(0, 350),
  }));
  notifySnapshotListeners();
}

export function registerScrollController(handle: ScrollControlHandle | null): () => void {
  activeScroll = handle;
  notifySnapshotListeners();
  return () => {
    if (activeScroll === handle) {
      activeScroll = null;
      notifySnapshotListeners();
    }
  };
}

export function registerMediaController(handle: MediaControlHandle | null): () => void {
  activeMedia = handle;
  notifySnapshotListeners();
  return () => {
    if (activeMedia === handle) {
      activeMedia = null;
      notifySnapshotListeners();
    }
  };
}

export function registerLfm3Controller(handle: Lfm3ControlHandle | null): () => void {
  activeLfm3 = handle;
  return () => {
    if (activeLfm3 === handle) activeLfm3 = null;
  };
}

export function updateLastAssistantMessage(msg: AssistantMessageSummary | null): void {
  lastAssistantMsg = msg;
  notifySnapshotListeners();
}

export function registerActiveComposerController(handle: ComposerControlHandle | null): () => void {
  activeComposer = handle;
  notifySnapshotListeners();
  return () => {
    if (activeComposer === handle) {
      activeComposer = null;
      notifySnapshotListeners();
    }
  };
}

export function registerNavigationController(handle: NavigationControlHandle | null): () => void {
  activeNavigation = handle;
  return () => {
    if (activeNavigation === handle) activeNavigation = null;
  };
}

export function registerTeamTabController(handle: TeamTabControlHandle | null): () => void {
  activeTeamTab = handle;
  return () => {
    if (activeTeamTab === handle) activeTeamTab = null;
  };
}

export function getAppUiSnapshot(): AppUiSnapshot {
  if (cachedSnapshot) {
    return cachedSnapshot;
  }
  const composerText = activeComposer ? activeComposer.getText() : "";
  const canSubmit = activeComposer ? activeComposer.canSubmit() : false;
  const availableActions: string[] = ["ui.snapshot", "navigate"];
  if (activeComposer) {
    availableActions.push("composer.get", "composer.set_text", "composer.clear", "composer.submit");
  }
  if (lastAssistantMsg) {
    availableActions.push("speech.read_aloud", "speech.stop");
  }
  if (activeTeamTab) {
    availableActions.push("team.switch_tab");
  }
  if (activeScroll) {
    availableActions.push("scroll");
  }
  if (activeMedia?.hasImage()) {
    availableActions.push("show_image");
  }

  cachedSnapshot = {
    pathname: uiMeta.pathname,
    screen: uiMeta.screen,
    activeServerId: uiMeta.activeServerId,
    activeAgentId: uiMeta.activeAgentId,
    activeSessionTitle: uiMeta.activeSessionTitle,
    activeWorkspaceId: uiMeta.activeWorkspaceId,
    recentMessages: recentContextMessages,
    scrollPosition: activeScroll ? activeScroll.getPosition() : "bottom",
    visibleMedia: {
      hasImage: activeMedia ? activeMedia.hasImage() : false,
      imageLabel: activeMedia ? activeMedia.getImageLabel() : null,
    },
    composerDraft: composerText,
    composer: {
      attached: Boolean(activeComposer),
      text: composerText,
      canSubmit,
    },
    lastAssistantMessage: lastAssistantMsg
      ? {
          id: lastAssistantMsg.id,
          textPreview: lastAssistantMsg.text.slice(0, 400),
          fullLength: lastAssistantMsg.text.length,
        }
      : null,
    availableActions,
    updatedAt: Date.now(),
  };
  return cachedSnapshot;
}

function resolveRoutePath(args: Record<string, unknown>): string | null {
  if (typeof args.route === "string" && args.route.trim()) return args.route.trim();
  const screen = typeof args.screen === "string" ? args.screen.trim() : "";
  switch (screen) {
    case "home":
    case "sessions":
      return "/sessions";
    case "team":
      return "/team";
    case "new":
      return "/new";
    case "settings":
      return "/settings";
    case "inbox":
      return "/inbox";
    case "schedules":
      return "/schedules";
    default:
      return null;
  }
}

function runNavigateCommand(args: Record<string, unknown>): Record<string, unknown> {
  const agentId = typeof args.agentId === "string" ? args.agentId.trim() : "";
  if (agentId) {
    const serverId =
      (typeof args.serverId === "string" && args.serverId.trim()) || uiMeta.activeServerId;
    if (!serverId || !activeNavigation) {
      return { ok: false, error: "Hôte inconnu ou navigation indisponible" };
    }
    activeNavigation.openAgent({ serverId, agentId });
    return { ok: true, openedAgent: agentId, serverId };
  }
  const path = resolveRoutePath(args);
  if (!path || !activeNavigation) {
    return { ok: false, error: "Route invalide ou navigation indisponible" };
  }
  activeNavigation.navigateToPath(path);
  return { ok: true, navigatedTo: path };
}

async function runComposerCommand(
  command: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!activeComposer) {
    return { ok: false, error: "Aucun champ de saisie actif sur cet écran" };
  }
  if (command === "composer.get") {
    return { ok: true, text: activeComposer.getText(), canSubmit: activeComposer.canSubmit() };
  }
  if (command === "composer.set_text") {
    const text = typeof args.text === "string" ? args.text : "";
    const mode = args.mode === "append" ? "append" : "replace";
    activeComposer.setText(text, mode);
    notifySnapshotListeners();
    return { ok: true, text: activeComposer.getText() };
  }
  if (command === "composer.clear") {
    activeComposer.clear();
    notifySnapshotListeners();
    return { ok: true, text: "" };
  }
  if (command === "composer.submit") {
    if (!activeComposer.canSubmit()) {
      return { ok: false, error: "Envoi impossible pour le moment" };
    }
    await activeComposer.submit();
    notifySnapshotListeners();
    return { ok: true, submitted: true };
  }
  return { ok: false, error: `Commande composer inconnue: ${command}` };
}

function runSpeechCommand(command: string, args: Record<string, unknown>): Record<string, unknown> {
  if (command === "speech.stop") {
    const wasSpeaking = isReadAloudActive();
    stopReadAloud();
    return { ok: true, stopped: true, wasSpeaking };
  }
  const rawArgText = typeof args.text === "string" ? args.text.trim() : "";
  const text = rawArgText || lastAssistantMsg?.text || "";
  if (!text) {
    return { ok: false, error: "Aucun texte à lire à voix haute" };
  }
  const id = typeof args.id === "string" ? args.id : (lastAssistantMsg?.id ?? "app-control-tts");
  startReadAloud(id, text);
  return { ok: true, speakingId: id, length: text.length };
}

const CONTEXT_ASSISTANT_MAX = 200;
const CONTEXT_USER_MAX = 120;
const CONTEXT_TOTAL_MAX = 600;

/** One line, cut at the last sentence end within `max` chars (else at a word, with an ellipsis). */
export function truncateAtSentence(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const head = flat.slice(0, max);
  const sentenceEnd = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("! "),
    head.lastIndexOf("? "),
    head.lastIndexOf(" : "),
  );
  if (sentenceEnd >= max * 0.4) return head.slice(0, sentenceEnd + 1).trim();
  const wordEnd = head.lastIndexOf(" ");
  return `${head.slice(0, wordEnd > max * 0.4 ? wordEnd : max).trim()}…`;
}

export function formatActivePaseoContext(snap: AppUiSnapshot = getAppUiSnapshot()): string {
  // Same shape as the LoRA training contexts (lfm3-audio-rust-poc training/DATA_SPEC.md): short
  // screen name and id, no workspace id; the model read the raw route and ids aloud (29/11).
  const screen = snap.activeAgentId && snap.screen.includes("workspace/") ? "agent" : snap.screen;
  const agentId = snap.activeAgentId ? snap.activeAgentId.slice(0, 7) : "none";
  const header = `[CONTEXTE ACTIF PASEO]\nscreen=${screen} | agentId=${agentId} | title=${snap.activeSessionTitle ?? "none"} | scroll=${snap.scrollPosition} | hasImage=${snap.visibleMedia.hasImage} (${snap.visibleMedia.imageLabel ?? "none"})`;
  let msgs = "(aucun message récent)";
  if (snap.recentMessages.length > 0) {
    // Training contexts hold one or two short lines (median 166 chars in all, max 255): a long
    // context pushed the first audio from ~0.5 s to 2.4-3 s on the phone (03/12). Keep the last
    // line of each role, in order, cut at a sentence end; read_aloud keeps the full text elsewhere.
    const lastOf = (role: RecentContextMessage["role"]) =>
      snap.recentMessages.filter((m) => m.role === role).slice(-1)[0];
    const kept = [lastOf("user"), lastOf("assistant")].filter((m): m is RecentContextMessage =>
      Boolean(m),
    );
    kept.sort((a, b) => snap.recentMessages.indexOf(a) - snap.recentMessages.indexOf(b));
    msgs = kept
      .map(
        (m) =>
          `${m.role}: ${truncateAtSentence(m.text, m.role === "user" ? CONTEXT_USER_MAX : CONTEXT_ASSISTANT_MAX)}`,
      )
      .join("\n");
  } else if (snap.lastAssistantMessage) {
    msgs = `assistant: ${truncateAtSentence(snap.lastAssistantMessage.textPreview, CONTEXT_ASSISTANT_MAX)}`;
  }
  const draftLine = snap.composerDraft
    ? `composerDraft: ${truncateAtSentence(snap.composerDraft, CONTEXT_USER_MAX)}`
    : "";
  return [header, msgs, draftLine].filter(Boolean).join("\n").slice(0, CONTEXT_TOTAL_MAX);
}

function runUiViewCommand(command: string, args: Record<string, unknown>): Record<string, unknown> {
  if (command === "scroll") {
    const dir = String(args.direction ?? "down") as ScrollDirection;
    if (!activeScroll) {
      return { ok: false, error: "Aucun scroll actif sur cet écran" };
    }
    activeScroll.scroll(dir);
    notifySnapshotListeners();
    return { ok: true, direction: dir };
  }
  if (command === "show_image") {
    if (!activeMedia || !activeMedia.hasImage()) {
      return { ok: false, error: "Aucune image visible dans la session" };
    }
    const opened = activeMedia.showImage();
    return { ok: opened, imageLabel: activeMedia.getImageLabel() };
  }
  return { ok: false, error: `Commande vue inconnue: ${command}` };
}

function runLfm3ControlCommand(
  command: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (!activeLfm3) return { ok: false, error: "Panneau LFM3 non monté" };
  switch (command) {
    case "lfm3.connect":
      // handsFree:false keeps the microphone closed: test clips only, no room sound.
      activeLfm3.connect({ handsFree: args.handsFree !== false });
      return { ok: true };
    case "lfm3.disconnect":
      activeLfm3.disconnect();
      return { ok: true };
    case "lfm3.cancel":
      activeLfm3.cancel();
      return { ok: true };
    case "lfm3.send_text": {
      const text = String(args.text ?? "").trim();
      if (!text) return { ok: false, error: "text requis" };
      activeLfm3.sendText(text);
      return { ok: true, sent: text };
    }
    case "lfm3.send_audio": {
      const pcm = String(args.pcm16kBase64 ?? "");
      if (!pcm) return { ok: false, error: "pcm16kBase64 requis" };
      // `more`: another part follows (the daemon caps a request near 100 kB).
      activeLfm3.sendAudio(pcm, args.more === true);
      return { ok: true, bytes: Math.floor((pcm.length * 3) / 4) };
    }
    case "lfm3.state":
      return { ok: true, state: activeLfm3.getState() };
    default:
      return { ok: false, error: `Commande LFM3 inconnue: ${command}` };
  }
}

export async function executeAppControlCommand(
  command: string,
  args: Record<string, unknown> = {},
  source: UsageEventSource = "assistant_local",
): Promise<Record<string, unknown>> {
  trackUsageEvent(`control.${command}`, { screen: uiMeta.screen, source });

  if (command === "ui.snapshot") {
    return { ok: true, snapshot: getAppUiSnapshot() };
  }

  if (command === "navigate") {
    return runNavigateCommand(args);
  }

  if (command.startsWith("composer.")) {
    return runComposerCommand(command, args);
  }

  if (command === "speech.read_aloud" || command === "speech.stop") {
    return runSpeechCommand(command, args);
  }

  if (command === "scroll" || command === "show_image") {
    return runUiViewCommand(command, args);
  }

  if (command.startsWith("lfm3.")) {
    return runLfm3ControlCommand(command, args);
  }

  if (command === "team.switch_tab") {
    const tab = typeof args.tab === "string" ? args.tab.trim() : "";
    if (!tab || !activeTeamTab) {
      return { ok: false, error: "Onglet ou écran Équipe inactif" };
    }
    activeTeamTab.switchTab(tab);
    return { ok: true, tab };
  }

  return { ok: false, error: `Commande inconnue: ${command}` };
}
