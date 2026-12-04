import { describe, expect, it, vi } from "vitest";
import { clearPendingConfirmation } from "./voice-confirmation";
import { executeLfm3PaseoTool, splitMarkdownPath } from "./lfm3-voice-client";
import * as appControl from "./app-control-bridge";
import * as api from "./api";
import * as directory from "./voice-session-directory";
import type { VoiceSessionCandidate } from "./voice-session-resolver";

vi.mock("@/audio", () => ({
  createAudioEngine: vi.fn(),
}));

vi.mock("./voice-session-directory", () => ({
  resolveSpokenSession: vi.fn(),
  getDisplayedVoiceSession: vi.fn(() => null),
  getLastAgentMessage: vi.fn(async () => null),
  freshVoiceSessionCandidates: vi.fn(async () => []),
  sendToVoiceSession: vi.fn(async () => undefined),
  interruptVoiceSession: vi.fn(async () => undefined),
}));

const TARGET = { baseUrl: "http://localhost:6767", headers: {} };

function candidate(id: string, title: string, cwd: string): VoiceSessionCandidate {
  return { serverId: "srv", id, title, cwd, status: "running", pinned: false };
}

const MONTRE = candidate("5a869a2f-1111", "Montre Core 5", "/home/j/Documents/GitHub/testMontre");
const ECHO_FW = candidate("2f4ba691-4444", "Écho firmware", "/home/j/Documents/GitHub/echo-libre");
const ECHO_UI = candidate("225c89c2-5555", "echo ui", "/home/j/Documents/GitHub/echo-libre");

/** Calls a tool, then (for confirmed actions) repeats it in a later user turn. */
async function callConfirmed(name: string, args: Record<string, unknown>) {
  clearPendingConfirmation();
  const first = await executeLfm3PaseoTool(TARGET, name, args, "", { turn: 1 });
  expect(first).toMatchObject({ ok: false, needs_confirmation: true });
  return executeLfm3PaseoTool(TARGET, name, args, "", { turn: 2 });
}

describe("lfm3-voice-client tool bridge", () => {
  it("lists sessions from homelab daemon and filters active agents", async () => {
    const spy = vi.spyOn(api, "homelabFetchJson").mockResolvedValue({
      ok: true,
      cwd: "/repo",
      agents: [
        {
          id: "a1",
          title: "Boss",
          status: "running",
          machine: "colab",
          model: "qwen3",
        },
        {
          id: "a2",
          title: "Idle",
          status: "idle",
          machine: "mac",
          model: "qwen3",
        },
      ],
    });

    const res = await executeLfm3PaseoTool(
      { baseUrl: "http://localhost:6767", headers: {} },
      "list_sessions",
      {
        status: "active",
      },
    );

    expect(spy).toHaveBeenCalled();
    expect(res.ok).toBe(true);
    expect(res.count).toBe(1);
    spy.mockRestore();
  });

  it("lists relevant sessions of every folder from the app directory, most recent first", async () => {
    vi.mocked(directory.freshVoiceSessionCandidates).mockResolvedValueOnce([
      { ...ECHO_UI, status: "idle", lastActivityAt: Date.now() - 60_000 },
      { ...MONTRE, pinned: true, lastActivityAt: Date.now() - 3_600_000 },
    ]);
    const spy = vi.spyOn(api, "homelabFetchJson");

    const res = await executeLfm3PaseoTool(TARGET, "list_sessions", {});

    expect(spy).not.toHaveBeenCalled();
    expect(res.count).toBe(2);
    // Only the keys the model learned (fr7): ok, count, sessions[{id, title, folder, status}].
    expect(Object.keys(res).sort()).toEqual(["count", "ok", "sessions"]);
    expect(Object.keys((res.sessions as object[])[0]).sort()).toEqual([
      "folder",
      "id",
      "status",
      "title",
    ]);
    expect((res.sessions as Array<{ title: string }>)[0].title).toBe("Montre Core 5");
    spy.mockRestore();
  });

  it("sends the composer as is for submit_draft", async () => {
    const spy = vi
      .spyOn(appControl, "executeAppControlCommand")
      .mockResolvedValue({ ok: true, submitted: true });

    const res = await executeLfm3PaseoTool(
      { baseUrl: "http://localhost:6767", headers: {} },
      "submit_draft",
      {},
    );

    expect(spy).toHaveBeenCalledWith("composer.submit", {}, "assistant_local");
    expect(res.ok).toBe(true);
    spy.mockRestore();
  });

  it("opens the resolved agent for switch_session", async () => {
    vi.mocked(directory.resolveSpokenSession).mockResolvedValue({
      kind: "match",
      session: MONTRE,
      via: "name",
    });
    const spy = vi
      .spyOn(appControl, "executeAppControlCommand")
      .mockResolvedValue({ ok: true, openedAgent: MONTRE.id });

    const res = await executeLfm3PaseoTool(TARGET, "switch_session", {
      session: "la montre",
    });

    expect(directory.resolveSpokenSession).toHaveBeenCalledWith("la montre");
    expect(spy).toHaveBeenCalledWith(
      "navigate",
      { agentId: MONTRE.id, serverId: "srv" },
      "assistant_local",
    );
    expect(res.ok).toBe(true);
    spy.mockRestore();
  });

  it("sends to the one resolved agent, never through the broadcasting daemon route", async () => {
    vi.mocked(directory.resolveSpokenSession).mockResolvedValue({
      kind: "match",
      session: MONTRE,
      via: "name",
    });
    const fetchSpy = vi.spyOn(api, "homelabFetchJson");

    const res = await callConfirmed("send", {
      session: "montre",
      text: "Continue en autonomie.",
    });

    expect(directory.sendToVoiceSession).toHaveBeenCalledWith(MONTRE, "Continue en autonomie.");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res).toMatchObject({
      ok: true,
      delivered: true,
      session: { title: "Montre Core 5" },
    });
    fetchSpy.mockRestore();
  });

  it("sends nothing and lists candidates when the session is ambiguous", async () => {
    vi.mocked(directory.sendToVoiceSession).mockClear();
    vi.mocked(directory.resolveSpokenSession).mockResolvedValue({
      kind: "ambiguous",
      candidates: [ECHO_FW, ECHO_UI],
    });

    const res = await executeLfm3PaseoTool(TARGET, "send", {
      session: "écho",
      text: "Salut",
    });

    expect(directory.sendToVoiceSession).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    expect(res.candidates).toHaveLength(2);
  });

  it("interrupts the named agent for real", async () => {
    vi.mocked(directory.resolveSpokenSession).mockResolvedValue({
      kind: "match",
      session: MONTRE,
      via: "name",
    });
    const spy = vi
      .spyOn(appControl, "executeAppControlCommand")
      .mockResolvedValue({ ok: true, stopped: true, wasSpeaking: false });

    const res = await callConfirmed("interrupt_session", {
      session_id: "montre",
    });

    expect(directory.interruptVoiceSession).toHaveBeenCalledWith(MONTRE);
    expect(res).toMatchObject({ ok: true, stopped: "agent" });
    spy.mockRestore();
  });

  it("only silences the assistant when it was talking and no session is named", async () => {
    vi.mocked(directory.interruptVoiceSession).mockClear();
    vi.mocked(directory.getDisplayedVoiceSession).mockReturnValue(MONTRE);
    const spy = vi
      .spyOn(appControl, "executeAppControlCommand")
      .mockResolvedValue({ ok: true, stopped: true, wasSpeaking: false });

    const res = await executeLfm3PaseoTool(TARGET, "interrupt_session", {}, "", {
      assistantSpeaking: true,
    });

    expect(directory.interruptVoiceSession).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, stopped: "speech" });

    clearPendingConfirmation();
    const quiet = await callConfirmed("interrupt_session", {});
    expect(directory.interruptVoiceSession).toHaveBeenCalledWith(MONTRE);
    expect(quiet).toMatchObject({ ok: true, stopped: "agent" });
    spy.mockRestore();
  });

  it("asks the daemon for cwd + file in read_markdown", async () => {
    vi.mocked(directory.getDisplayedVoiceSession).mockReturnValue(MONTRE);
    const spy = vi
      .spyOn(api, "homelabFetchJson")
      .mockResolvedValue({ file: "handoff/montre.md", content: "# Montre" });

    const res = await executeLfm3PaseoTool(TARGET, "read_markdown", {
      path: "handoff/montre.md",
    });

    expect(spy).toHaveBeenCalledWith(
      TARGET,
      `/api/homelab/doc?cwd=${encodeURIComponent(
        MONTRE.cwd,
      )}&file=${encodeURIComponent("handoff/montre.md")}`,
    );
    expect(res).toMatchObject({ ok: true, content: "# Montre" });
    spy.mockRestore();
  });

  it("cuts and masks the markdown content at 1800 characters on a sentence end", async () => {
    vi.mocked(directory.getDisplayedVoiceSession).mockReturnValueOnce(MONTRE);
    const body = `# Montre\nmot de passe : hunter2secret\n${"Une phrase de la note. ".repeat(120)}`;
    const spy = vi
      .spyOn(api, "homelabFetchJson")
      .mockResolvedValue({ file: "handoff/montre.md", content: body });
    const res = await executeLfm3PaseoTool(TARGET, "read_markdown", { path: "handoff/montre.md" });
    expect(res.ok).toBe(true);
    const content = String(res.content);
    expect(content.length).toBeLessThanOrEqual(1800);
    expect(content.endsWith("note.")).toBe(true);
    expect(content).not.toContain("hunter2secret");
    expect(content).toContain("(secret masqué)");
    spy.mockRestore();
  });

  describe("summarize_session", () => {
    it("resolves the spoken name, never navigates, and returns state + last message", async () => {
      vi.mocked(directory.resolveSpokenSession).mockResolvedValueOnce({
        kind: "match",
        session: { ...MONTRE, status: "idle" },
        via: "name",
      });
      vi.mocked(directory.getLastAgentMessage).mockResolvedValueOnce(
        "## Bilan\nLe **flash** est fini. Reste à tester le Bluetooth. Mot de passe : abc12345",
      );
      const exec = vi.spyOn(appControl, "executeAppControlCommand");
      const res = await executeLfm3PaseoTool(TARGET, "summarize_session", { session: "montre" });
      expect(exec).not.toHaveBeenCalled();
      expect(res).toEqual({
        ok: true,
        session: { id: "5a869a2", title: "Montre Core 5", folder: "testMontre", status: "idle" },
        last_message:
          "Bilan Le flash est fini. Reste à tester le Bluetooth. Mot de passe : (secret masqué)",
      });
      exec.mockRestore();
    });

    it("also accepts session_id, reports waiting, and cuts at about 600 characters", async () => {
      vi.mocked(directory.resolveSpokenSession).mockResolvedValueOnce({
        kind: "match",
        session: { ...MONTRE, awaitingUser: true },
        via: "id",
      });
      vi.mocked(directory.getLastAgentMessage).mockResolvedValueOnce(
        "Je continue le travail sur le module. ".repeat(40),
      );
      const res = await executeLfm3PaseoTool(TARGET, "summarize_session", {
        session_id: "5a869a2",
      });
      expect(directory.resolveSpokenSession).toHaveBeenLastCalledWith("5a869a2");
      expect((res.session as Record<string, unknown>).status).toBe("waiting");
      const last = String(res.last_message);
      expect(last.length).toBeLessThanOrEqual(600);
      expect(last.endsWith("module.")).toBe(true);
    });

    it("returns last_message null when the session has no agent message", async () => {
      vi.mocked(directory.resolveSpokenSession).mockResolvedValueOnce({
        kind: "match",
        session: MONTRE,
        via: "name",
      });
      vi.mocked(directory.getLastAgentMessage).mockResolvedValueOnce(null);
      const res = await executeLfm3PaseoTool(TARGET, "summarize_session", { session: "montre" });
      expect(res).toMatchObject({ ok: true, last_message: null });
    });

    it("fails like switch_session when the name is ambiguous or unknown", async () => {
      vi.mocked(directory.resolveSpokenSession).mockResolvedValueOnce({
        kind: "ambiguous",
        candidates: [ECHO_FW, ECHO_UI],
      });
      const res = await executeLfm3PaseoTool(TARGET, "summarize_session", { session: "écho" });
      expect(res).toMatchObject({ ok: false });
      expect(String(res.error)).toContain("Plusieurs sessions");
      vi.mocked(directory.resolveSpokenSession).mockResolvedValueOnce({
        kind: "none",
        candidates: [],
      });
      const none = await executeLfm3PaseoTool(TARGET, "summarize_session", { session: "zzz" });
      expect(none).toMatchObject({ ok: false, error: "Aucune session ne correspond à « zzz »." });
      expect(await executeLfm3PaseoTool(TARGET, "summarize_session", {})).toEqual({
        ok: false,
        error: "session manquant",
      });
    });
  });

  it("splits an absolute markdown path into folder and file", () => {
    expect(splitMarkdownPath({ path: "/home/j/repo/docs/CARTE.md" }, null)).toEqual({
      cwd: "/home/j/repo/docs",
      file: "CARTE.md",
    });
    expect(splitMarkdownPath({ path: "docs/CARTE.md" }, null)).toBeNull();
    expect(splitMarkdownPath({ path: "x.md", cwd: "~/repo" }, null)).toEqual({
      cwd: "~/repo",
      file: "x.md",
    });
  });

  describe("spoken confirmation", () => {
    const resolveMontre = () =>
      vi.mocked(directory.resolveSpokenSession).mockResolvedValue({
        kind: "match",
        session: MONTRE,
        via: "name",
      });

    it("asks first and does nothing when sending to another session", async () => {
      resolveMontre();
      vi.mocked(directory.getDisplayedVoiceSession).mockReturnValue(ECHO_UI);
      vi.mocked(directory.sendToVoiceSession).mockClear();
      clearPendingConfirmation();
      const res = await executeLfm3PaseoTool(
        TARGET,
        "send",
        { session: "montre", text: "Bonjour" },
        "",
        { turn: 1 },
      );
      expect(directory.sendToVoiceSession).not.toHaveBeenCalled();
      expect(res).toMatchObject({
        ok: false,
        needs_confirmation: true,
        summary: "Envoyer « Bonjour » à la session Montre Core 5 ?",
      });
    });

    it("does not confirm on a retry within the same user turn", async () => {
      resolveMontre();
      vi.mocked(directory.getDisplayedVoiceSession).mockReturnValue(ECHO_UI);
      vi.mocked(directory.sendToVoiceSession).mockClear();
      clearPendingConfirmation();
      const args = { session: "montre", text: "Bonjour" };
      await executeLfm3PaseoTool(TARGET, "send", args, "", { turn: 4 });
      const again = await executeLfm3PaseoTool(TARGET, "send", args, "", {
        turn: 4,
      });
      expect(again.needs_confirmation).toBe(true);
      expect(directory.sendToVoiceSession).not.toHaveBeenCalled();
    });

    it("does not confirm with other arguments", async () => {
      resolveMontre();
      vi.mocked(directory.getDisplayedVoiceSession).mockReturnValue(ECHO_UI);
      vi.mocked(directory.sendToVoiceSession).mockClear();
      clearPendingConfirmation();
      await executeLfm3PaseoTool(TARGET, "send", { session: "montre", text: "A" }, "", { turn: 1 });
      const other = await executeLfm3PaseoTool(
        TARGET,
        "send",
        { session: "montre", text: "B" },
        "",
        { turn: 2 },
      );
      expect(other.needs_confirmation).toBe(true);
      expect(directory.sendToVoiceSession).not.toHaveBeenCalled();
    });

    it("lets a send to the displayed session through without asking", async () => {
      resolveMontre();
      vi.mocked(directory.getDisplayedVoiceSession).mockReturnValue(MONTRE);
      vi.mocked(directory.sendToVoiceSession).mockClear();
      clearPendingConfirmation();
      const res = await executeLfm3PaseoTool(
        TARGET,
        "send",
        { session: "montre", text: "Bonjour" },
        "",
        { turn: 1 },
      );
      expect(res).toMatchObject({ ok: true, delivered: true });
    });

    it("keeps draft sans confirmation", async () => {
      const spy = vi.spyOn(appControl, "executeAppControlCommand").mockResolvedValue({ ok: true });
      const res = await executeLfm3PaseoTool(TARGET, "draft", {
        text: "Bonjour",
      });
      expect(res).toMatchObject({ ok: true });
      spy.mockRestore();
    });

    it("asks before stopping an agent", async () => {
      resolveMontre();
      vi.mocked(directory.interruptVoiceSession).mockClear();
      clearPendingConfirmation();
      const spy = vi
        .spyOn(appControl, "executeAppControlCommand")
        .mockResolvedValue({ ok: true, wasSpeaking: false });
      const res = await executeLfm3PaseoTool(
        TARGET,
        "interrupt_session",
        { session: "montre" },
        "",
        { turn: 1 },
      );
      expect(directory.interruptVoiceSession).not.toHaveBeenCalled();
      expect(res).toMatchObject({ needs_confirmation: true });
      spy.mockRestore();
    });
  });
});
