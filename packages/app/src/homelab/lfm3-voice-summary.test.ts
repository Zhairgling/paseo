import { describe, expect, it } from "vitest";
import type { Lfm3ToolLogEntry } from "./lfm3-voice-client";
import {
  describeLfm3Tool,
  shouldShowLfm3Indicator,
  summarizeLfm3Status,
} from "./lfm3-voice-summary";

const ready = {
  connectionState: "ready" as const,
  userSpeaking: false,
  isGenerating: false,
  handsFree: true,
};

function tool(
  name: string,
  output: Record<string, unknown>,
  args: Record<string, unknown> = {},
): Lfm3ToolLogEntry {
  return { id: "t", name, arguments: args, output, ts: 0 };
}

describe("summarizeLfm3Status", () => {
  it("puts the user's speech before the reply, and the reply before the open mic", () => {
    expect(summarizeLfm3Status({ ...ready, userSpeaking: true, isGenerating: true }).label).toBe(
      "Je t'écoute…",
    );
    expect(summarizeLfm3Status({ ...ready, isGenerating: true }).label).toBe("Je réponds…");
    expect(summarizeLfm3Status(ready).label).toBe("Micro ouvert");
    expect(summarizeLfm3Status({ ...ready, handsFree: false })).toEqual({
      label: "Micro coupé",
      variant: "muted",
    });
  });

  it("names a pending or failed connection", () => {
    expect(summarizeLfm3Status({ ...ready, connectionState: "connecting" }).label).toBe(
      "Connexion…",
    );
    expect(summarizeLfm3Status({ ...ready, connectionState: "error" }).variant).toBe("error");
  });
});

describe("describeLfm3Tool, résumé de session et lecture de document", () => {
  it("names the summarized session and the markdown file", () => {
    const session = { id: "abc1234", title: "Montre Core 5", folder: "testMontre", status: "idle" };
    expect(
      describeLfm3Tool(tool("summarize_session", { ok: true, session, last_message: null })),
    ).toBe("Session résumée : Montre Core 5");
    expect(describeLfm3Tool(tool("summarize_session", { ok: true }))).toBe("Session résumée");
    expect(
      describeLfm3Tool(
        tool("read_markdown", { ok: true, file: "handoff/montre.md", content: "x" }),
      ),
    ).toBe("Document lu : handoff/montre.md");
    expect(
      describeLfm3Tool(tool("read_markdown", { ok: false, error: "Fichier introuvable" })),
    ).toBe("Échec : Fichier introuvable");
  });
});

describe("describeLfm3Tool", () => {
  it("names the session a tool acted on", () => {
    const session = { id: "abc1234", title: "Montre", folder: "testMontre", status: "idle" };
    expect(describeLfm3Tool(tool("switch_session", { ok: true, session }))).toBe(
      "Session ouverte : Montre",
    );
    expect(describeLfm3Tool(tool("send", { ok: true, delivered: true, session }))).toBe(
      "Message envoyé à Montre",
    );
    expect(
      describeLfm3Tool(tool("interrupt_session", { ok: true, stopped: "agent", session })),
    ).toBe("Agent arrêté : Montre");
  });

  it("tells a silenced reply from a stopped agent", () => {
    expect(describeLfm3Tool(tool("interrupt_session", { ok: true, stopped: "speech" }))).toBe(
      "Lecture coupée",
    );
  });

  it("counts listed sessions", () => {
    expect(describeLfm3Tool(tool("list_sessions", { ok: true, count: 1 }))).toBe(
      "1 session listée",
    );
    expect(describeLfm3Tool(tool("list_sessions", { ok: true, count: 4 }))).toBe(
      "4 sessions listées",
    );
  });

  it("shows a failure's error, clipped to one line", () => {
    expect(
      describeLfm3Tool(
        tool("switch_session", { ok: false, error: "Aucune session ne correspond à « x »." }),
      ),
    ).toBe("Échec : Aucune session ne correspond à « x ».");
    const long = describeLfm3Tool(tool("send", { ok: false, error: "x".repeat(200) }));
    expect(long.length).toBe(90);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("shouldShowLfm3Indicator", () => {
  it("hides the pill where the composer card or the Team panel controls the assistant", () => {
    expect(shouldShowLfm3Indicator("/team", true)).toBe(false);
    expect(shouldShowLfm3Indicator("/h/srv/workspace/ws1", true)).toBe(false);
    expect(shouldShowLfm3Indicator("/h/srv/agent/a1", true)).toBe(false);
    expect(shouldShowLfm3Indicator("/new", true)).toBe(false);
    expect(shouldShowLfm3Indicator("/settings", true)).toBe(true);
    expect(shouldShowLfm3Indicator("/h/srv/workspace/ws1", false)).toBe(true);
  });
});
