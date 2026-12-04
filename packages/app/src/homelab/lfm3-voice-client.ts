import { createAudioEngine, type AudioEngine } from "@/audio";
import { homelabFetchJson, type DaemonHttpTarget, type HomelabTeamView } from "./api";
import {
  executeAppControlCommand,
  formatActivePaseoContext,
  getAppUiSnapshot,
  getLastAssistantMessageText,
  subscribeAppUiSnapshot,
} from "./app-control-bridge";
import { toMarkdownContent, toReadAloudOutput, toSessionSummaryText } from "./spoken-text";
import {
  getDisplayedVoiceSession,
  getLastAgentMessage,
  interruptVoiceSession,
  freshVoiceSessionCandidates,
  resolveSpokenSession,
  sendToVoiceSession,
} from "./voice-session-directory";
import { checkConfirmation, confirmationRequest } from "./voice-confirmation";
import {
  describeUnresolved,
  summarizeVoiceSession,
  type VoiceSessionCandidate,
} from "./voice-session-resolver";
import { buildVoiceSessionListing, voiceSessionState } from "./voice-session-relevance";
import { trackUsageEvent } from "./usage-stats";

export const DEFAULT_LFM3_WS_URL = "ws://100.67.68.24:18765";

export type Lfm3ConnectionState = "disconnected" | "connecting" | "ready" | "error";

export interface Lfm3ToolLogEntry {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  output: Record<string, unknown>;
  ts: number;
}

export interface Lfm3TurnMetrics {
  ttftMs: number;
  ttfaMs: number;
  totalMs: number;
  cancelled: boolean;
}

export interface Lfm3VoiceState {
  connectionState: Lfm3ConnectionState;
  wsUrl: string;
  modelLabel: string;
  isCapturing: boolean;
  /** Hands-free: the microphone streams continuously and the server finds what was said. */
  handsFree: boolean;
  /** Hands-free: the server hears the user talking right now. */
  userSpeaking: boolean;
  isGenerating: boolean;
  streamingText: string;
  lastError: string;
  metrics: Lfm3TurnMetrics | null;
  toolLogs: Lfm3ToolLogEntry[];
  /** What LFM3 heard in Julien's last spoken turn (server ASR pass, display only). */
  heard: string;
  /**
   * The phone is still playing the assistant's voice. A long read_aloud is generated in ~15 s and plays for
   * a minute or more after isGenerating went false (04/12 : no way to stop it, the stop button was gone).
   */
  speaking: boolean;
}

function contextKey(snap: ReturnType<typeof getAppUiSnapshot>): string {
  const last = snap.lastAssistantMessage;
  return [
    snap.screen,
    snap.activeAgentId ?? "",
    last ? `${last.id}:${last.fullLength}` : "",
    snap.recentMessages.length,
    snap.composerDraft.length,
  ].join("|");
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function matchesStatusFilter(status: string, filter: string): boolean {
  const running = status.toLowerCase() === "running";
  if (filter === "active" || filter === "running") return running;
  if (filter === "idle") return !running;
  return true;
}

async function runListSessionsTool(
  target: DaemonHttpTarget,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const statusFilter = typeof args.status === "string" ? args.status.toLowerCase() : "all";
  // The app's own directory covers every folder; /api/homelab/team only one (miBand8 by default).
  // Only what Julien is busy with (voice-session-relevance.ts); switch_session still finds the rest.
  const all = await freshVoiceSessionCandidates();
  if (all.length > 0) {
    // Exactly the shape the model learned (fr7 data, experiments/contrat_outils.py): ok, count, sessions.
    const { sessions } = buildVoiceSessionListing(all, { status: statusFilter });
    return { ok: true, count: sessions.length, sessions };
  }
  const team = await homelabFetchJson<HomelabTeamView>(target, "/api/homelab/team");
  const agents = (team.agents ?? []).filter((a) => matchesStatusFilter(a.status, statusFilter));
  return {
    ok: true,
    count: agents.length,
    sessions: agents.slice(0, 8).map((a) => ({
      id: a.id,
      title: a.title,
      status: a.status,
      machine: a.machine,
      model: a.model,
    })),
  };
}

function spokenSessionQuery(args: Record<string, unknown>): string {
  return String(args.session ?? args.session_id ?? "").trim();
}

async function runSwitchSessionTool(
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const query = spokenSessionQuery(args);
  if (!query) return { ok: false, error: "session manquant" };
  const resolution = await resolveSpokenSession(query);
  if (resolution.kind !== "match") return describeUnresolved(query, resolution);
  const { session } = resolution;
  const res = await executeAppControlCommand(
    "navigate",
    { agentId: session.id, serverId: session.serverId },
    "assistant_local",
  );
  return { ...res, session: summarizeVoiceSession(session) };
}

/**
 * summarize_session: the state and the last agent message of ANOTHER session, without leaving the
 * screen (switch_session opens it, read_aloud reads the displayed one). The name is resolved like
 * switch_session. last_message comes from the daemon's timeline tail (getLastAgentMessage): the
 * store alone would be empty for a session never opened; null only when the session has no
 * agent message yet or the host does not answer.
 */
async function runSummarizeSessionTool(
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const query = spokenSessionQuery(args);
  if (!query) return { ok: false, error: "session manquant" };
  const resolution = await resolveSpokenSession(query);
  if (resolution.kind !== "match") return describeUnresolved(query, resolution);
  const { session } = resolution;
  const summary = summarizeVoiceSession(session);
  const text = await getLastAgentMessage(session);
  const spoken = text ? toSessionSummaryText(text) : "";
  return {
    ok: true,
    session: { ...summary, status: voiceSessionState(session) },
    last_message: spoken || null,
  };
}

async function runSendTool(
  args: Record<string, unknown>,
  context: Lfm3ToolContext,
): Promise<Record<string, unknown>> {
  const message = String(args.text ?? args.message ?? "").trim();
  const query = spokenSessionQuery(args);
  if (!message) return { ok: false, error: "message vide" };
  if (!query) {
    await executeAppControlCommand(
      "composer.set_text",
      { text: message, mode: "replace" },
      "assistant_local",
    );
    return executeAppControlCommand("composer.submit", {}, "assistant_local");
  }
  // One agent or nothing: /api/homelab/send used to broadcast to every running agent.
  const resolution = await resolveSpokenSession(query);
  if (resolution.kind !== "match") return describeUnresolved(query, resolution);
  const displayedId = getDisplayedVoiceSession()?.id;
  if (resolution.session.id !== displayedId) {
    const key = `send\u0000${resolution.session.id}\u0000${message}`;
    if (checkConfirmation(key, context.turn ?? 0) === "ask") {
      const preview = message.length > 160 ? `${message.slice(0, 160)}…` : message;
      return confirmationRequest(
        `Envoyer « ${preview} » à la session ${resolution.session.title} ?`,
      );
    }
  }
  await sendToVoiceSession(resolution.session, message);
  return {
    ok: true,
    delivered: true,
    session: summarizeVoiceSession(resolution.session),
  };
}

export interface Lfm3ToolContext {
  /** The assistant was talking (its reply or a read-aloud) when the user spoke. */
  assistantSpeaking?: boolean;
  /** Counter of user turns, for spoken confirmations (see voice-confirmation.ts). */
  turn?: number;
}

/**
 * interrupt_session: "Interrompre un agent en cours ou couper la lecture vocale".
 * A named session (or "l'agent", "cette session") is interrupted for real. Without one, a
 * talking assistant is silenced; otherwise the displayed agent is stopped if it is running.
 */
async function runInterruptTool(
  args: Record<string, unknown>,
  context: Lfm3ToolContext,
): Promise<Record<string, unknown>> {
  const query = spokenSessionQuery(args);
  const speech = await executeAppControlCommand("speech.stop", {}, "assistant_local");
  const wasSpeaking = context.assistantSpeaking === true || speech.wasSpeaking === true;
  if (!query) {
    if (wasSpeaking) return { ok: true, stopped: "speech" };
    const displayed = getDisplayedVoiceSession();
    if (!displayed || displayed.status !== "running") {
      return {
        ok: true,
        stopped: "speech",
        note: "Aucun agent en cours sur cet écran",
      };
    }
    if (needsStopConfirmation(displayed, context)) {
      return confirmationRequest(`Arrêter l'agent de la session ${displayed.title} ?`);
    }
    await interruptVoiceSession(displayed);
    return {
      ok: true,
      stopped: "agent",
      session: summarizeVoiceSession(displayed),
    };
  }
  const resolution = await resolveSpokenSession(query);
  if (resolution.kind !== "match") return describeUnresolved(query, resolution);
  if (needsStopConfirmation(resolution.session, context)) {
    return confirmationRequest(`Arrêter l'agent de la session ${resolution.session.title} ?`);
  }
  await interruptVoiceSession(resolution.session);
  return {
    ok: true,
    stopped: "agent",
    session: summarizeVoiceSession(resolution.session),
  };
}

function needsStopConfirmation(session: VoiceSessionCandidate, context: Lfm3ToolContext): boolean {
  return checkConfirmation(`interrupt\u0000${session.id}`, context.turn ?? 0) === "ask";
}

// Engines without streamPcm16 (web) play whole sources: the server generates ~5x faster than real
// time, so buffer a whole short reply (<= 8 s of 24 kHz int16) and play it as ONE segment, with no
// gaps between play() calls. Native streams each chunk instead (see playAudioDelta).
const MAX_BUFFERED_AUDIO_BYTES = 24_000 * 2 * 8;

const KNOWN_LFM3_TOOLS = new Set([
  "list_sessions",
  "switch_session",
  "summarize_session",
  "scroll",
  "show_image",
  "draft",
  "send",
  "send_message",
  "submit_draft",
  "read_aloud",
  "stop_speech",
  "read_markdown",
  "interrupt_session",
  "brainstorm_or_reply",
  "point_on_screen",
]);

/** The daemon reads `file` inside `cwd` only; a bare path is split or anchored on the session. */
export function splitMarkdownPath(
  args: Record<string, unknown>,
  sessionCwd: string | null,
): { cwd: string; file: string } | null {
  const rawPath = String(args.path ?? args.file ?? "").trim();
  if (!rawPath) return null;
  const explicitCwd = String(args.cwd ?? "").trim();
  if (explicitCwd) return { cwd: explicitCwd, file: rawPath };
  if (rawPath.startsWith("/") || rawPath.startsWith("~/")) {
    const cut = rawPath.lastIndexOf("/");
    return { cwd: rawPath.slice(0, cut) || "/", file: rawPath.slice(cut + 1) };
  }
  return sessionCwd ? { cwd: sessionCwd, file: rawPath } : null;
}

async function runReadMarkdownTool(
  target: DaemonHttpTarget,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!String(args.path ?? args.file ?? "").trim()) return { ok: false, error: "path manquant" };
  const location = splitMarkdownPath(args, getDisplayedVoiceSession()?.cwd ?? null);
  if (!location) {
    return {
      ok: false,
      error: "Chemin relatif sans session affichée : donne le chemin complet",
    };
  }
  const query = `cwd=${encodeURIComponent(location.cwd)}&file=${encodeURIComponent(location.file)}`;
  const doc = await homelabFetchJson<{ file?: string; content?: string }>(
    target,
    `/api/homelab/doc?${query}`,
  );
  return {
    ok: true,
    file: doc.file ?? location.file,
    content: toMarkdownContent(doc.content ?? ""),
  };
}

// LFM3 reads the message itself, in its own voice: the tool only hands it the text.
function runReadAloudTool(): Record<string, unknown> {
  const text = getLastAssistantMessageText();
  if (!text?.trim()) return { ok: false, error: "Aucun message de l'agent à lire" };
  return { ok: true, ...toReadAloudOutput(text) };
}

function runPassiveTool(name: string, args: Record<string, unknown>): Record<string, unknown> {
  if (name === "point_on_screen") {
    return { ok: true, target: String(args.target ?? "").trim() };
  }
  return { ok: true, mode: "pure_s2s", topic: String(args.topic ?? "").trim() };
}

/** Tools that map one-to-one on an App Control command of the screen. */
function runScreenTool(
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  switch (name) {
    case "scroll":
      return executeAppControlCommand(
        "scroll",
        { direction: String(args.direction ?? "down") },
        "assistant_local",
      );
    case "show_image":
      return executeAppControlCommand("show_image", {}, "assistant_local");
    case "draft":
      return executeAppControlCommand(
        "composer.set_text",
        { text: String(args.text ?? ""), mode: "replace" },
        "assistant_local",
      );
    case "submit_draft":
      // Sends what is already in the composer, as dictated earlier with draft.
      return executeAppControlCommand("composer.submit", {}, "assistant_local");
    default:
      return executeAppControlCommand("speech.stop", {}, "assistant_local");
  }
}

export async function executeLfm3PaseoTool(
  target: DaemonHttpTarget,
  name: string,
  args: Record<string, unknown>,
  utterance = "",
  context: Lfm3ToolContext = {},
): Promise<Record<string, unknown>> {
  if (!KNOWN_LFM3_TOOLS.has(name)) {
    trackUsageEvent("lfm3.tool_parse_fail", {
      source: "assistant_local",
      meta: { rawName: name, utterance },
    });
    return { ok: false, error: `Outil inconnu: ${name}` };
  }
  trackUsageEvent("lfm3.tool_parse_ok", {
    source: "assistant_local",
    meta: { tool: name, utterance },
  });

  switch (name) {
    case "list_sessions":
      return runListSessionsTool(target, args);
    case "switch_session":
      return runSwitchSessionTool(args);
    case "summarize_session":
      return runSummarizeSessionTool(args);
    case "scroll":
    case "show_image":
    case "draft":
    case "submit_draft":
    case "stop_speech":
      return runScreenTool(name, args);
    case "send":
    case "send_message":
      return runSendTool(args, context);
    case "read_aloud":
      return runReadAloudTool();
    case "interrupt_session":
      return runInterruptTool(args, context);
    case "brainstorm_or_reply":
    case "point_on_screen":
      return runPassiveTool(name, args);
    case "read_markdown":
      return runReadMarkdownTool(target, args);
    default:
      return { ok: false, error: `Outil inconnu: ${name}` };
  }
}

export class Lfm3VoiceClient {
  private ws: WebSocket | null = null;
  private audio: AudioEngine | null = null;
  private target: DaemonHttpTarget;
  private listeners = new Set<() => void>();
  private unsubContext: (() => void) | null = null;
  private lastAgentKey = "";
  private lastUtterance = "";
  /** Bumped whenever Julien starts speaking or types: spoken confirmations need a later turn. */
  private userTurn = 0;
  private turnStartMs = 0;
  private playbackQueue: Promise<void> = Promise.resolve();
  private pendingAudioChunks: Uint8Array[] = [];
  private pendingAudioBytes = 0;
  private pendingSampleRate = 24_000;
  /** Ordered writes of streamed chunks; a cancel bumps the generation so queued ones are dropped. */
  private streamChain: Promise<void> = Promise.resolve();
  private streamGeneration = 0;
  /** Between speech_started and speech_stopped, audio still arriving belongs to a cut reply. */
  private dropAudio = false;
  /** The user spoke over the assistant: an "arrête" in this turn means "tais-toi". */
  private spokeOverAssistant = false;
  private state: Lfm3VoiceState = {
    connectionState: "disconnected",
    wsUrl: DEFAULT_LFM3_WS_URL,
    modelLabel: "",
    isCapturing: false,
    handsFree: false,
    userSpeaking: false,
    isGenerating: false,
    streamingText: "",
    lastError: "",
    metrics: null,
    toolLogs: [],
    heard: "",
    speaking: false,
  };
  private speakingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(target: DaemonHttpTarget, wsUrl = DEFAULT_LFM3_WS_URL) {
    this.target = target;
    this.state.wsUrl = wsUrl;
  }

  setTarget(target: DaemonHttpTarget): void {
    this.target = target;
  }

  getState(): Lfm3VoiceState {
    return this.state;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<Lfm3VoiceState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private ensureAudio(): AudioEngine {
    if (this.audio) return this.audio;
    this.audio = createAudioEngine(
      {
        onCaptureData: (pcm) => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN && this.state.isCapturing) {
            this.ws.send(
              JSON.stringify({
                type: "input.audio.chunk",
                pcm_16k_base64: uint8ToBase64(pcm),
              }),
            );
          }
        },
        onVolumeLevel: () => undefined,
        onInterruption: () => {
          this.cancelResponse();
        },
      },
      { traceLabel: "lfm3-voice", captureMode: "conversation" },
    );
    return this.audio;
  }

  private pushSessionConfig(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const snap = getAppUiSnapshot();
    this.lastAgentKey = contextKey(snap);
    // A streaming engine plays each chunk as it arrives at its native 16 kHz: the server sends
    // that rate band-limited and in small chunks. Otherwise replies are buffered (see below).
    const streams = Boolean(this.ensureAudio().streamPcm16);
    this.ws.send(
      JSON.stringify({
        type: "session.config",
        system_prompt: formatActivePaseoContext(snap),
        tools_enabled: true,
        language_hint: "fr",
        audio_chunk_ms: streams ? 160 : 240,
        ...(streams ? { audio_out_rate: 16_000 } : {}),
        vad: this.state.handsFree,
      }),
    );
  }

  /** `handsFree: false` connects with the microphone closed (tests while people talk nearby). */
  connect(wsUrl?: string, options: { handsFree?: boolean } = {}): void {
    const openMic = options.handsFree ?? true;
    const url = (wsUrl ?? this.state.wsUrl).trim() || DEFAULT_LFM3_WS_URL;
    this.disconnect();
    this.emit({ connectionState: "connecting", wsUrl: url, lastError: "" });
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.addEventListener("open", () => {
      this.pushSessionConfig();
      // Hands-free by default: talking is enough, and talking over a reply cuts it.
      if (openMic) void this.setHandsFree(true);
      this.unsubContext = subscribeAppUiSnapshot(() => {
        const snap = getAppUiSnapshot();
        // Messages load after the session opens: resend when what the model would read changes.
        if (contextKey(snap) !== this.lastAgentKey) {
          this.pushSessionConfig();
        }
      });
    });

    socket.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        void this.handleServerMessage(msg);
      } catch {
        // Ignore non-JSON frames
      }
    });

    socket.addEventListener("error", () => {
      this.emit({
        connectionState: "error",
        lastError: `Connexion WebSocket échouée (${url})`,
      });
    });

    socket.addEventListener("close", () => {
      if (this.ws === socket) {
        this.ws = null;
        this.emit({
          connectionState: "disconnected",
          isCapturing: false,
          isGenerating: false,
        });
      }
    });
  }

  disconnect(): void {
    this.unsubContext?.();
    this.unsubContext = null;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.streamGeneration += 1;
    // Stop capture too: disconnecting mid push-to-talk otherwise left the mic open.
    void this.audio?.stopCapture().catch(() => undefined);
    this.audio?.clearQueue();
    this.audio?.stop();
    this.emit({
      connectionState: "disconnected",
      isCapturing: false,
      isGenerating: false,
      handsFree: false,
      userSpeaking: false,
    });
  }

  private flushAudioBuffer(): void {
    if (this.pendingAudioBytes === 0) return;
    const merged = new Uint8Array(this.pendingAudioBytes);
    let offset = 0;
    for (const chunk of this.pendingAudioChunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    this.pendingAudioChunks = [];
    this.pendingAudioBytes = 0;
    const sr = this.pendingSampleRate;
    const buf = merged.buffer;
    // Chain only the enqueue, not the playback: the engine has its own queue. Awaiting play()
    // here left the engine idle between segments, so it released the audio session and
    // re-requested focus for the next one, which is an audible gap on Android.
    this.playbackQueue = this.playbackQueue
      .then(async () => {
        const engine = this.ensureAudio();
        await engine.initialize();
        void engine
          .play({
            arrayBuffer: async () => buf,
            size: buf.byteLength,
            type: `audio/pcm;rate=${sr};bits=16`,
          })
          .catch(() => undefined);
        return;
      })
      .catch(() => undefined);
  }

  /** Keeps `speaking` true while audio plays; checked every 400 ms, false after two silent checks. */
  private markSpeaking(): void {
    if (!this.state.speaking) this.emit({ speaking: true });
    if (this.speakingTimer) return;
    let silent = 0;
    this.speakingTimer = setInterval(() => {
      const busy =
        Boolean(this.audio?.isPlaying()) || this.pendingAudioBytes > 0 || this.state.isGenerating;
      silent = busy ? 0 : silent + 1;
      if (silent >= 2) this.clearSpeaking();
    }, 400);
  }

  private clearSpeaking(): void {
    if (this.speakingTimer) clearInterval(this.speakingTimer);
    this.speakingTimer = null;
    if (this.state.speaking) this.emit({ speaking: false });
  }

  private playAudioDelta(msg: Record<string, unknown>): void {
    const b64 = typeof msg.pcm_24k_base64 === "string" ? msg.pcm_24k_base64 : "";
    if (!b64 || this.dropAudio) return;
    this.markSpeaking();
    this.pendingSampleRate = typeof msg.sample_rate === "number" ? msg.sample_rate : 24_000;
    const bytes = new Uint8Array(base64ToArrayBuffer(b64));
    const engine = this.ensureAudio();
    if (engine.streamPcm16) {
      const generation = this.streamGeneration;
      const rate = this.pendingSampleRate;
      this.streamChain = this.streamChain
        .then(() =>
          generation === this.streamGeneration ? engine.streamPcm16?.(bytes, rate) : undefined,
        )
        .catch(() => undefined);
      return;
    }
    this.pendingAudioChunks.push(bytes);
    this.pendingAudioBytes += bytes.byteLength;
    if (this.pendingAudioBytes >= MAX_BUFFERED_AUDIO_BYTES) {
      this.flushAudioBuffer();
    }
  }

  private async handleToolCallMessage(msg: Record<string, unknown>): Promise<void> {
    const id = String(msg.id ?? "tc-0");
    const name = String(msg.name ?? "");
    const args = (msg.arguments ?? {}) as Record<string, unknown>;
    const output = await executeLfm3PaseoTool(this.target, name, args, this.lastUtterance, {
      // Not isPlaying() now: this reply's own preamble may already be playing.
      assistantSpeaking: this.spokeOverAssistant,
      turn: this.userTurn,
    }).catch((err: unknown) => ({
      ok: false,
      error: err instanceof Error ? err.message : "Erreur exécution outil",
    }));
    this.emit({
      toolLogs: [
        { id, name, arguments: args, output, ts: Date.now() },
        ...this.state.toolLogs,
      ].slice(0, 12),
    });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "tool.result", name, output }));
    }
  }

  /** Hands-free input events: speech start (barge-in), what the model heard, speech end. */
  private handleInputEvent(type: string, msg: Record<string, unknown>): void {
    if (type === "input.speech_started") {
      // The user talks: whatever plays or is still on its way belongs to the previous reply.
      this.dropAudio = true;
      this.userTurn += 1;
      this.spokeOverAssistant = Boolean(this.audio?.isPlaying());
      this.stopPlayback();
      this.emit({ userSpeaking: true, isGenerating: false, streamingText: "" });
      return;
    }
    if (type === "input.transcript") {
      this.emit({ heard: String(msg.text ?? "").trim() });
      return;
    }
    this.dropAudio = false;
    if (msg.accepted === true) {
      this.turnStartMs = Date.now();
      this.lastUtterance = "(audio_vad)";
      trackUsageEvent("lfm3.vad_utterance", { source: "assistant_local" });
    }
    this.emit({ userSpeaking: false, isGenerating: msg.accepted === true });
  }

  private async handleServerMessage(msg: Record<string, unknown>): Promise<void> {
    const type = String(msg.type ?? "");
    switch (type) {
      case "session.ready":
        this.emit({
          connectionState: "ready",
          modelLabel: `${String(msg.model ?? "LFM3-Audio-2B")} (${String(msg.backend ?? "cuda")})`,
          lastError: "",
        });
        return;
      case "response.text.delta":
        this.emit({
          isGenerating: true,
          streamingText: `${this.state.streamingText}${String(msg.text ?? "")}`,
        });
        return;
      case "response.audio.delta":
        this.playAudioDelta(msg);
        return;
      case "input.speech_started":
      case "input.transcript":
      case "input.speech_stopped":
        this.handleInputEvent(type, msg);
        return;
      case "response.tool_call":
        await this.handleToolCallMessage(msg);
        return;
      case "response.done": {
        this.flushAudioBuffer();
        this.spokeOverAssistant = false;
        const wsRttMs = this.turnStartMs > 0 ? Date.now() - this.turnStartMs : 0;
        const ttftMs = Number(msg.ttft_ms ?? 0);
        const ttfaMs = Number(msg.ttfa_ms ?? 0);
        trackUsageEvent("lfm3.latency", {
          source: "assistant_local",
          meta: { wsRttMs, ttftMs, ttfaMs },
        });
        this.emit({
          isGenerating: false,
          metrics: {
            ttftMs,
            ttfaMs,
            totalMs: Number(msg.total_ms ?? 0),
            cancelled: Boolean(msg.cancelled),
          },
        });
        return;
      }
      case "error":
        this.emit({
          isGenerating: false,
          lastError: String(msg.message ?? "Erreur LFM3"),
        });
    }
  }

  async startPushToTalk(): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.emit({ lastError: "Connecte d'abord LFM3 avant de parler." });
      return;
    }
    this.cancelResponse();
    this.emit({ isCapturing: true, streamingText: "", lastError: "" });
    try {
      const engine = this.ensureAudio();
      await engine.initialize();
      await engine.startCapture();
      trackUsageEvent("lfm3.ptt_start", { source: "assistant_local" });
    } catch (err) {
      this.emit({
        isCapturing: false,
        lastError: err instanceof Error ? err.message : "Micro indisponible",
      });
    }
  }

  async commitPushToTalk(): Promise<void> {
    if (this.audio) {
      await this.audio.stopCapture();
    }
    this.turnStartMs = Date.now();
    this.lastUtterance = "(audio_ptt)";
    this.userTurn += 1;
    this.emit({ isCapturing: false, isGenerating: true, streamingText: "" });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "input.audio.commit" }));
    }
  }

  /**
   * Test hook (App Control `lfm3.send_audio`): sends a recorded 16 kHz clip as if the microphone had
   * heard it. Hands-free: 1 s of silence follows so the server VAD ends the utterance; otherwise the
   * clip is committed like a push-to-talk turn.
   */
  sendAudioClip(pcm16kBase64: string, more = false): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.emit({ lastError: "Connecte d'abord le WebSocket LFM3." });
      return;
    }
    const pcm = new Uint8Array(base64ToArrayBuffer(pcm16kBase64));
    const chunkBytes = 16_000 * 2 * 0.1;
    const send = (bytes: Uint8Array) =>
      this.ws?.send(
        JSON.stringify({
          type: "input.audio.chunk",
          pcm_16k_base64: uint8ToBase64(bytes),
        }),
      );
    this.turnStartMs = Date.now();
    this.lastUtterance = "(audio_test)";
    this.userTurn += 1;
    for (let i = 0; i < pcm.length; i += chunkBytes) send(pcm.subarray(i, i + chunkBytes));
    if (more) return;
    if (this.state.handsFree) {
      const silence = new Uint8Array(chunkBytes);
      for (let i = 0; i < 10; i += 1) send(silence);
      return;
    }
    this.emit({ isGenerating: true, streamingText: "" });
    this.ws.send(JSON.stringify({ type: "input.audio.commit" }));
  }

  /** Test hook (App Control `lfm3.state`): what the panel shows, in a compact form. */
  getTestSnapshot(): Record<string, unknown> {
    const s = this.state;
    return {
      connectionState: s.connectionState,
      modelLabel: s.modelLabel,
      handsFree: s.handsFree,
      userSpeaking: s.userSpeaking,
      isGenerating: s.isGenerating,
      reply: s.streamingText,
      lastError: s.lastError,
      metrics: s.metrics,
      tools: s.toolLogs.slice(-5),
      heard: s.heard,
    };
  }

  sendTextPrompt(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.emit({ lastError: "Connecte d'abord le WebSocket LFM3." });
      return;
    }
    this.turnStartMs = Date.now();
    this.lastUtterance = clean;
    this.userTurn += 1;
    trackUsageEvent("lfm3.text_prompt", { source: "assistant_local" });
    this.emit({ isGenerating: true, streamingText: "", lastError: "" });
    this.ws.send(JSON.stringify({ type: "input.text", text: clean }));
  }

  private stopPlayback(): void {
    this.streamGeneration += 1;
    this.pendingAudioChunks = [];
    this.pendingAudioBytes = 0;
    this.audio?.clearQueue();
    this.audio?.stop();
    this.clearSpeaking();
  }

  /** Opens or closes the continuous microphone; the server detects speech while it is open. */
  async setHandsFree(on: boolean): Promise<void> {
    if (on && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) return;
    this.emit({ handsFree: on, userSpeaking: false, lastError: "" });
    this.pushSessionConfig();
    const engine = this.ensureAudio();
    if (!on) {
      await engine.stopCapture().catch(() => undefined);
      this.emit({ isCapturing: false });
      return;
    }
    try {
      await engine.initialize();
      await engine.startCapture();
      this.emit({ isCapturing: true });
      trackUsageEvent("lfm3.hands_free_start", { source: "assistant_local" });
    } catch (err) {
      this.emit({
        handsFree: false,
        isCapturing: false,
        lastError: err instanceof Error ? err.message : "Micro indisponible",
      });
      this.pushSessionConfig();
    }
  }

  cancelResponse(): void {
    this.stopPlayback();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "response.cancel" }));
    }
    this.emit({ isGenerating: false });
  }
}
