import { describe, expect, it } from "vitest";
import {
  describeUnresolved,
  normalizeSpokenName,
  resolveVoiceSession,
  type VoiceSessionCandidate,
} from "./voice-session-resolver";

function session(
  id: string,
  title: string,
  cwd: string,
  extra: Partial<VoiceSessionCandidate> = {},
): VoiceSessionCandidate {
  return { serverId: "srv", id, title, cwd, status: "idle", pinned: false, ...extra };
}

const SESSIONS: VoiceSessionCandidate[] = [
  session("5a869a2f-1111", "Montre Core 5", "/home/j/Documents/GitHub/testMontre", {
    status: "running",
    pinned: true,
  }),
  session("fc4b9ac0-2222", "Satellites ESP", "/home/j/Documents/GitHub/esp", { pinned: true }),
  session("ef96ca01-3333", "Caporal-ia", "/Users/j/kill-echod/ia"),
  session("2f4ba691-4444", "Écho firmware", "/home/j/Documents/GitHub/echo-libre"),
  session("225c89c2-5555", "echo ui", "/home/j/Documents/GitHub/echo-libre"),
  session("59a0246a-6666", "ajucode (reprise 54a367c1)", "/home/j/Documents/GitHub/paseo"),
  session("f965ad41-7777", "Sonar", "/home/j/Documents/GitHub/echo-libre"),
  session("aa11bb22-8888", "Colab etc", "/home/j/homelab/paseo-colab"),
];

function resolvedId(query: string, options = {}): string | null {
  const res = resolveVoiceSession(query, SESSIONS, options);
  return res.kind === "match" ? res.session.id : null;
}

describe("normalizeSpokenName", () => {
  it("drops accents and case and applies spoken aliases", () => {
    expect(normalizeSpokenName("L'Écho")).toBe("l echo");
    expect(normalizeSpokenName("à ji code")).toBe("ajucode");
    expect(normalizeSpokenName("RFM 3")).toBe("lfm3");
    expect(normalizeSpokenName("mi band huit")).toBe("miband 8");
  });
});

describe("resolveVoiceSession", () => {
  it("finds a session by a word of its title, insensitive to case and accents", () => {
    expect(resolvedId("montre")).toBe("5a869a2f-1111");
    expect(resolvedId("la Montre")).toBe("5a869a2f-1111");
    expect(resolvedId("satellite")).toBe("fc4b9ac0-2222");
    expect(resolvedId("les satellites")).toBe("fc4b9ac0-2222");
    expect(resolvedId("caporal")).toBe("ef96ca01-3333");
    expect(resolvedId("sonar")).toBe("f965ad41-7777");
  });

  it("accepts the whole title and number words", () => {
    expect(resolvedId("Montre Core cinq")).toBe("5a869a2f-1111");
    expect(resolvedId("le firmware de l'écho")).toBe("2f4ba691-4444");
  });

  it("matches the folder name and mangled transcriptions", () => {
    expect(resolvedId("paseo colab")).toBe("aa11bb22-8888");
    expect(resolvedId("à ji code")).toBe("59a0246a-6666");
    expect(resolvedId("club exetera")).toBe("aa11bb22-8888");
    expect(resolvedId("lia")).toBe("ef96ca01-3333");
    expect(resolvedId("sattelites")).toBe("fc4b9ac0-2222");
  });

  it("resolves an id or an id prefix, even spelled out with spaces", () => {
    expect(resolvedId("ef96ca0")).toBe("ef96ca01-3333");
    expect(resolvedId("e f 9 6 c a")).toBe("ef96ca01-3333");
    expect(resolvedId("5a869a2f-1111")).toBe("5a869a2f-1111");
  });

  it("does not read the reprise id inside a title as the session's name", () => {
    expect(resolvedId("reprise")).toBeNull();
  });

  it("returns every plausible session when the name is ambiguous", () => {
    const res = resolveVoiceSession("écho", SESSIONS);
    expect(res.kind).toBe("ambiguous");
    if (res.kind !== "ambiguous") return;
    expect(res.candidates.map((c) => c.id).sort()).toEqual(["225c89c2-5555", "2f4ba691-4444"]);
  });

  it("is ambiguous on an id prefix shared by two sessions", () => {
    const twins = [session("ab12cd-1", "A", "/a"), session("ab12ef-2", "B", "/b")];
    expect(resolveVoiceSession("ab12", twins).kind).toBe("ambiguous");
  });

  it("prefers the pinned session when two have the same name", () => {
    const twins = [
      session("old-1", "Montre", "/m"),
      session("new-2", "Montre", "/m", { pinned: true }),
    ];
    const res = resolveVoiceSession("montre", twins);
    expect(res.kind === "match" && res.session.id).toBe("new-2");
  });

  it("stays ambiguous when two same-name sessions are both unpinned", () => {
    const twins = [session("old-1", "Montre", "/m"), session("new-2", "Montre", "/m")];
    expect(resolveVoiceSession("montre", twins).kind).toBe("ambiguous");
  });

  it("reports nothing found with hints, pinned first", () => {
    const res = resolveVoiceSession("frigate", SESSIONS);
    expect(res.kind).toBe("none");
    if (res.kind !== "none") return;
    expect(res.candidates[0].pinned).toBe(true);
    const out = describeUnresolved("frigate", res);
    expect(out.ok).toBe(false);
    expect(out.error).toContain("frigate");
    expect(out.candidates.length).toBeGreaterThan(0);
  });

  it("maps 'cette session' and 'l'agent' to the session on screen", () => {
    const options = { activeAgentId: "f965ad41-7777", activeServerId: "srv" };
    expect(resolvedId("cette session", options)).toBe("f965ad41-7777");
    expect(resolvedId("l'agent", options)).toBe("f965ad41-7777");
    expect(resolveVoiceSession("cette session", SESSIONS).kind).toBe("none");
  });

  it("finds a session started by another agent by name (the 28/11 reprise sessions)", () => {
    const onlyChild = [
      session("echo-1", "echo ui", "/e"),
      session("5a869a21", "Montre Core 5 (reprise 53653ab4)", "/g", { isSubagent: true }),
    ];
    const r = resolveVoiceSession("montre", onlyChild);
    expect(r.kind === "match" && r.session.id).toBe("5a869a21");
  });

  it("prefers a top-level session over a child of the same name, and opens children by id", () => {
    const withSub = [
      session("parent-1", "Montre", "/m"),
      session("child-29", "Montre", "/m", { isSubagent: true }),
    ];
    const byName = resolveVoiceSession("montre", withSub);
    expect(byName.kind === "match" && byName.session.id).toBe("parent-1");
    const byId = resolveVoiceSession("child-29", withSub);
    expect(byId.kind === "match" && byId.session.id).toBe("child-29");
  });
});

describe("resolveVoiceSession, titres réels (03/12)", () => {
  const REAL: VoiceSessionCandidate[] = [
    session("af0109c1-1", "Satellites ESP Rust (reprise af0109c)", "/home/j/Documents/GitHub/esp"),
    session("5a869a2f-2", "Montre", "/home/j/Documents/GitHub/testMontre"),
    session("2f4ba691-3", "Écho firmware (reprise 4830d03)", "/home/j/Documents/GitHub/echo-libre"),
    session("f965ad41-4", "Sonar (reprise dcee06a3)", "/home/j/Documents/GitHub/echo-libre"),
    session("ef96ca01-5", "Caporal-ia (reprise 0cd58e6e)", "/Users/j/kill-echod/ia"),
    session("59a0246a-6", "ajucode", "/home/j/Documents/GitHub/paseo"),
  ];
  const id = (q: string) => {
    const r = resolveVoiceSession(q, REAL);
    return r.kind === "match" ? r.session.id : r.kind;
  };

  it("finds Satellite, Montre, Écho, Sonar, Caporal from capitalised or inflected names", () => {
    expect(id("Satellite")).toBe("af0109c1-1");
    expect(id("la session satellite")).toBe("af0109c1-1");
    expect(id("satellites")).toBe("af0109c1-1");
    expect(id("Montre")).toBe("5a869a2f-2");
    expect(id("Écho")).toBe("2f4ba691-3");
    expect(id("Sonar")).toBe("f965ad41-4");
    expect(id("Caporal")).toBe("ef96ca01-5");
  });

  it("keeps two satellite sessions ambiguous", () => {
    const two = [...REAL, session("fc4b9ac0-7", "Satellites ESP", "/home/j/Documents/GitHub/esp")];
    expect(resolveVoiceSession("satellite", two).kind).toBe("ambiguous");
  });

  it("prefers the open session over a closed one of the same name", () => {
    const sessions = [
      session("aaaa1111-1", "Montre", "/x/testMontre", { status: "closed" }),
      session("bbbb2222-2", "Montre", "/x/testMontre", { status: "idle" }),
    ];
    const r = resolveVoiceSession("montre", sessions);
    expect(r.kind === "match" && r.session.id).toBe("bbbb2222-2");
  });
});

describe("resolveVoiceSession picks the live session among look-alikes (04/12)", () => {
  const NOW = 1_800_000_000_000;
  const sat = (
    id: string,
    title: string,
    extra: Partial<VoiceSessionCandidate> = {},
  ): VoiceSessionCandidate => ({
    serverId: "s",
    id,
    title,
    cwd: "/home/julienc/Documents/GitHub/esp",
    status: "idle",
    pinned: false,
    ...extra,
  });
  const pool = [
    sat("a1", "Satellites ESP", { lastActivityAt: NOW - 3_600_000 }),
    sat("b2", "Satellites ESP : mémoire pour relais GATT (Hydrogène)", {
      lastActivityAt: NOW - 3_600_000,
    }),
    sat("c3", "Satellite esp Rust ha", { lastActivityAt: NOW - 3_600_000 }),
  ];

  it("« satellite TVSP » (ESP mal entendu) opens Satellites ESP, the closest title", () => {
    const res = resolveVoiceSession("satellites tvsp", pool, { now: NOW });
    expect(res.kind === "match" && res.session.id).toBe("a1");
  });

  it("keeps the only live one when the others are old", () => {
    const old = [
      pool[0],
      sat(pool[1].id, pool[1].title ?? "", { status: "closed" }),
      sat(pool[2].id, pool[2].title ?? "", { status: "closed" }),
    ];
    const res = resolveVoiceSession(
      "mémoire satellites",
      [...old.slice(1), { ...old[1], id: "d4", status: "idle", lastActivityAt: NOW - 60_000 }],
      { now: NOW },
    );
    expect(res.kind === "match" && res.session.id).toBe("d4");
  });
});

describe("resolveVoiceSession never prefers a closed session over a live one (essai du 04/12)", () => {
  const NOW = 1_800_000_000_000;
  const c = (
    id: string,
    title: string,
    status: string,
    extra: Partial<VoiceSessionCandidate> = {},
  ): VoiceSessionCandidate => ({
    serverId: "s",
    id,
    title,
    cwd: "/home/julienc/Documents/GitHub",
    status,
    pinned: false,
    ...extra,
  });

  it("« la session montre » opens the running Montre, not the old closed pinned « montre »", () => {
    const pool = [
      c("53653ab4", "montre", "closed", { pinned: true, lastActivityAt: NOW - 8 * 86_400_000 }),
      c("5a869a2e", "Montre", "running", { lastActivityAt: NOW - 60_000 }),
    ];
    const res = resolveVoiceSession("la session montre", pool, { now: NOW });
    expect(res.kind === "match" && res.session.id).toBe("5a869a2e");
  });

  it("« ajucode » opens the open ajucode session, not a closed one mentioning ajucode", () => {
    const pool = [
      c("7ad6c44a", "Je veux qu'on continue le projet ajucode.", "closed", { pinned: true }),
      c("59a02469", "ajucode (reprise 54a367c1)", "idle", {
        pinned: true,
        lastActivityAt: NOW - 60_000,
      }),
    ];
    const res = resolveVoiceSession("ajucode", pool, { now: NOW });
    expect(res.kind === "match" && res.session.id).toBe("59a02469");
  });
});
