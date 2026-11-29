import { describe, expect, it, vi } from "vitest";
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
  listVoiceSessionCandidates: vi.fn(() => []),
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

describe("lfm3-voice-client tool bridge", () => {
  it("lists sessions from homelab daemon and filters active agents", async () => {
    const spy = vi.spyOn(api, "homelabFetchJson").mockResolvedValue({
      ok: true,
      cwd: "/repo",
      agents: [
        { id: "a1", title: "Boss", status: "running", machine: "colab", model: "qwen3" },
        { id: "a2", title: "Idle", status: "idle", machine: "mac", model: "qwen3" },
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

  it("lists sessions of every folder from the app directory, pinned first", async () => {
    vi.mocked(directory.listVoiceSessionCandidates).mockReturnValueOnce([
      { ...ECHO_UI, status: "idle" },
      { ...MONTRE, pinned: true },
    ]);
    const spy = vi.spyOn(api, "homelabFetchJson");

    const res = await executeLfm3PaseoTool(TARGET, "list_sessions", {});

    expect(spy).not.toHaveBeenCalled();
    expect(res.count).toBe(2);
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

    const res = await executeLfm3PaseoTool(TARGET, "switch_session", { session: "la montre" });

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

    const res = await executeLfm3PaseoTool(TARGET, "send", {
      session: "montre",
      text: "Continue en autonomie.",
    });

    expect(directory.sendToVoiceSession).toHaveBeenCalledWith(MONTRE, "Continue en autonomie.");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, delivered: true, session: { title: "Montre Core 5" } });
    fetchSpy.mockRestore();
  });

  it("sends nothing and lists candidates when the session is ambiguous", async () => {
    vi.mocked(directory.sendToVoiceSession).mockClear();
    vi.mocked(directory.resolveSpokenSession).mockResolvedValue({
      kind: "ambiguous",
      candidates: [ECHO_FW, ECHO_UI],
    });

    const res = await executeLfm3PaseoTool(TARGET, "send", { session: "écho", text: "Salut" });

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

    const res = await executeLfm3PaseoTool(TARGET, "interrupt_session", { session_id: "montre" });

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

    const quiet = await executeLfm3PaseoTool(TARGET, "interrupt_session", {});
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
      `/api/homelab/doc?cwd=${encodeURIComponent(MONTRE.cwd)}&file=${encodeURIComponent("handoff/montre.md")}`,
    );
    expect(res).toMatchObject({ ok: true, content: "# Montre" });
    spy.mockRestore();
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
});
