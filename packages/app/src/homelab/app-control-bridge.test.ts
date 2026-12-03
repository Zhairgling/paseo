import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executeAppControlCommand,
  formatActivePaseoContext,
  getAppUiSnapshot,
  registerActiveComposerController,
  registerNavigationController,
  updateAppUiDisplayedAgent,
  updateAppUiLocation,
  updateLastAssistantMessage,
} from "./app-control-bridge";

vi.mock("@/utils/read-aloud", () => ({
  startReadAloud: vi.fn(),
  stopReadAloud: vi.fn(),
  isReadAloudActive: vi.fn(() => false),
}));

describe("app-control-bridge", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    updateLastAssistantMessage(null);
  });

  it("exposes live UI snapshot and controls the active composer", async () => {
    let draft = "bonjour";
    let submitted = false;

    updateAppUiLocation({ pathname: "/h/srv/agent/a1", screen: "agent", activeAgentId: "a1" });
    updateLastAssistantMessage({ id: "m1", text: "Voici la réponse finale." });
    cleanups.push(
      registerActiveComposerController({
        getText: () => draft,
        setText: (next, mode) => {
          draft = mode === "append" ? `${draft} ${next}` : next;
        },
        clear: () => {
          draft = "";
        },
        submit: () => {
          submitted = true;
        },
        canSubmit: () => true,
      }),
    );

    const snap = getAppUiSnapshot();
    expect(snap.screen).toBe("agent");
    expect(snap.composer.text).toBe("bonjour");
    expect(snap.lastAssistantMessage?.id).toBe("m1");
    expect(snap.availableActions).toContain("composer.set_text");
    expect(snap.availableActions).toContain("speech.read_aloud");

    await executeAppControlCommand("composer.set_text", { text: "stp", mode: "append" });
    expect(draft).toBe("bonjour stp");

    await executeAppControlCommand("composer.submit", {}, "agent_remote");
    expect(submitted).toBe(true);
  });

  it("navigates via registered navigation handle", async () => {
    const navigateToPath = vi.fn();
    cleanups.push(registerNavigationController({ navigateToPath, openAgent: vi.fn() }));

    const res = await executeAppControlCommand("navigate", { screen: "team" });
    expect(res.ok).toBe(true);
    expect(navigateToPath).toHaveBeenCalledWith("/team");
  });

  it("opens the agent itself when navigate names one, instead of the session list", async () => {
    const navigateToPath = vi.fn();
    const openAgent = vi.fn();
    cleanups.push(registerNavigationController({ navigateToPath, openAgent }));
    updateAppUiLocation({ pathname: "/", screen: "home", activeServerId: "srv-active" });

    await executeAppControlCommand("navigate", { screen: "sessions", agentId: "a1" });
    expect(openAgent).toHaveBeenLastCalledWith({ serverId: "srv-active", agentId: "a1" });

    await executeAppControlCommand("navigate", { agentId: "a2", serverId: "srv-2" });
    expect(openAgent).toHaveBeenLastCalledWith({ serverId: "srv-2", agentId: "a2" });
    expect(navigateToPath).not.toHaveBeenCalled();
  });

  it("tracks the displayed agent and clears only its own report", () => {
    updateAppUiDisplayedAgent({ serverId: "srv", agentId: "a1", title: "Montre" });
    expect(getAppUiSnapshot().activeAgentId).toBe("a1");
    updateAppUiDisplayedAgent({ serverId: "srv", agentId: "a2", title: "Sonar" });
    updateAppUiDisplayedAgent({ serverId: "srv", agentId: null, previousAgentId: "a1" });
    expect(getAppUiSnapshot().activeAgentId).toBe("a2");
    updateAppUiDisplayedAgent({ serverId: "srv", agentId: null, previousAgentId: "a2" });
    expect(getAppUiSnapshot().activeAgentId).toBeNull();
  });
});

describe("formatActivePaseoContext", () => {
  const long =
    "Premier point réglé, le pont répond bien. Deuxième point : il reste à tester le micro en conditions réelles, avec le bruit de la cuisine et la hotte allumée. Troisième point sans fin visible dans ce pavé qui continue encore longtemps avec du détail inutile pour la voix.";
  const base = getAppUiSnapshot();

  it("caps long messages to the training order of magnitude, at a sentence end", () => {
    const ctx = formatActivePaseoContext({
      ...base,
      recentMessages: [
        { role: "user", text: "a ".repeat(200) },
        { role: "assistant", text: "x".repeat(300) },
        { role: "assistant", text: long },
      ],
    });
    const lines = ctx.split("\n");
    const msgLines = lines.filter((l) => /^(user|assistant): /.test(l));
    expect(msgLines).toHaveLength(2);
    expect(msgLines[0].length).toBeLessThanOrEqual(130);
    expect(msgLines[1].length).toBeLessThanOrEqual(212);
    expect(msgLines[1].endsWith("point :")).toBe(false);
    expect(msgLines[1].endsWith(".")).toBe(true);
    expect(ctx.length).toBeLessThanOrEqual(600);
  });

  it("leaves short contexts untouched", () => {
    const ctx = formatActivePaseoContext({
      ...base,
      recentMessages: [{ role: "assistant", text: "Pont App Control prêt." }],
    });
    expect(ctx).toContain("\nassistant: Pont App Control prêt.");
  });
});
