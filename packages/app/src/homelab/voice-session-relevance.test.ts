import { describe, expect, it } from "vitest";
import { buildVoiceSessionListing, shortVoiceTitle } from "./voice-session-relevance";
import type { VoiceSessionCandidate } from "./voice-session-resolver";

const NOW = Date.parse("2026-12-03T23:10:00Z");
const H = 3_600_000;

function s(
  id: string,
  title: string,
  hoursAgo: number,
  extra: Partial<VoiceSessionCandidate> = {},
): VoiceSessionCandidate {
  return {
    serverId: "srv",
    id: `${id}0000`,
    title,
    cwd: "/home/j/Documents/GitHub/x",
    status: "closed",
    pinned: false,
    lastActivityAt: NOW - hoursAgo * H,
    ...extra,
  };
}

const POOL = [
  s("a1", "ajucode (reprise 54a367c1)", 0.1, { status: "idle", pinned: true }),
  s("b2", "bague", 0.2, { status: "idle", pinned: true }),
  s("c3", "Satellites ESP", 0.3, { status: "idle", pinned: true }),
  s("d4", "Écho : modes de son", 2),
  s("e5", "Écho firmware (reprise 4830d03)", 2, { pinned: true }),
  s("f6", "Montre : appli Carte", 0.8, { status: "idle" }),
  s("g7", "Revue perf montre : rendu", 8),
  s("h8", "BOSS mb8-attack-research — OTA", 80),
  s("i9", "Vieux test", 200),
  s("j0", "Newmiband", 30, { status: "error" }),
];

describe("buildVoiceSessionListing", () => {
  it("gives exactly the list Julien validated on 04/12 (his real sessions)", () => {
    const D = 24;
    const real = [
      s("aj", "ajucode (reprise 54a367c1)", 0, {
        status: "running",
        pinned: true,
        isSubagent: true,
      }),
      s("mo", "Montre", 0, { status: "idle", pinned: true, isSubagent: true }),
      s("ho", "homelab", 0, { status: "idle", pinned: true }),
      s("sa", "Satellites ESP", 2, { pinned: true, isSubagent: true }),
      s("ec", "Écho firmware (reprise 4830d03)", 2, { pinned: true, isSubagent: true }),
      s("ba", "bague", 5, { pinned: true }),
      s("bo", "BOSS mb8-attack-research — décompilation APK", 4.7 * D, {
        pinned: true,
        isSubagent: true,
      }),
      s("no", "noel", 0, { status: "idle" }),
      s("nm", "Newmiband", 1.9 * D, { status: "error" }),
      s("bt", "Batterie : écran/DPU", 0, { status: "idle", isSubagent: true }),
      s("ca", "Montre : appli Carte", 0, { status: "idle", isSubagent: true }),
      s("ep", "Écho : petites coquilles", 2, { isSubagent: true }),
      s("au", "Audit sécurité (lecture seule) — risque de briquage", 1.9 * D, {
        status: "error",
        isSubagent: true,
      }),
      s("ra", "Revue adverse LFM3 (hydrogène medium)", 26, { isSubagent: true }),
      s("je", "Je veux qu'on continue le projet ajucode.", 5 * D, { status: "idle" }),
      s("te", "T'es là ?", 6 * D, { status: "idle" }),
    ];
    const titles = buildVoiceSessionListing(real, { now: NOW, limit: 20 }).sessions.map(
      (x) => x.title,
    );
    expect(new Set(titles)).toEqual(
      new Set([
        "ajucode",
        "Montre",
        "homelab",
        "Satellites ESP",
        "Écho firmware",
        "bague",
        "noel",
        "Batterie : écran/DPU",
        "Montre : appli Carte",
      ]),
    );
  });

  it("caps the list and reports how many are hidden", () => {
    const res = buildVoiceSessionListing(POOL, { now: NOW, limit: 4 });
    expect(res.sessions).toHaveLength(4);
    expect(res.hidden).toBe(res.count_total - 4);
  });

  it("puts sessions waiting for Julien first, then running ones, with readable states", () => {
    const res = buildVoiceSessionListing(
      [
        ...POOL,
        s("k1", "Colab lourd", 5, { status: "running" }),
        s("l2", "Question ouverte", 20, { status: "idle", awaitingUser: true }),
      ],
      { now: NOW },
    );
    expect(res.sessions[0]).toMatchObject({
      title: "Question ouverte",
      status: "waiting",
    });
    expect(res.sessions[1]).toMatchObject({
      title: "Colab lourd",
      status: "running",
    });
    expect(res.sessions[2].status).toBe("idle");
  });

  it("filters by status", () => {
    const running = [...POOL, s("k1", "Colab lourd", 5, { status: "running" })];
    expect(
      buildVoiceSessionListing(running, {
        now: NOW,
        status: "running",
      }).sessions.map((x) => x.title),
    ).toEqual(["Colab lourd"]);
    expect(buildVoiceSessionListing(POOL, { now: NOW, status: "waiting" }).count_total).toBe(0);
  });

  it("keeps sessions waiting for Julien under the idle filter (fr7: « qui a besoin de moi » → idle)", () => {
    const pool = [...POOL, s("w1", "Question ouverte", 3, { status: "idle", awaitingUser: true })];
    const idle = buildVoiceSessionListing(pool, { now: NOW, status: "idle" }).sessions;
    expect(idle[0]).toMatchObject({ title: "Question ouverte", status: "waiting" });
  });

  it("drops disposable titles even pinned (Julien : pas besoin de BOSS)", () => {
    const res = buildVoiceSessionListing(
      [s("m1", "BOSS mb8 — OTA", 1, { pinned: true, status: "idle" })],
      {
        now: NOW,
      },
    );
    expect(res.count_total).toBe(0);
  });
});

describe("shortVoiceTitle", () => {
  it("drops the resume suffix and falls back to the folder", () => {
    expect(shortVoiceTitle("Caporal-ia (reprise 0cd58e6e)", "x")).toBe("Caporal-ia");
    expect(shortVoiceTitle(null, "testMontre")).toBe("testMontre");
  });
});
