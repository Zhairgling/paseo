import { describe, expect, it } from "vitest";
import { resolveSendTargetAgent } from "./homelab-send-target.js";

const AGENTS = [
  { id: "5a869a2f-aaaa", title: "Montre", lastStatus: "running" },
  { id: "5a86ffff-bbbb", title: "Autre", lastStatus: "idle" },
  { id: "fc4b9ac0-cccc", title: "Satellites", lastStatus: "running" },
  { id: "dead0000-dddd", title: "Archivé", lastStatus: "idle", archivedAt: "2026-11-01" },
];

describe("resolveSendTargetAgent", () => {
  it("returns exactly the named agent", () => {
    expect(resolveSendTargetAgent(AGENTS, "fc4b9ac0-cccc")).toEqual({
      ok: true,
      id: "fc4b9ac0-cccc",
    });
  });

  it("accepts a unique id prefix", () => {
    expect(resolveSendTargetAgent(AGENTS, "5a869a")).toEqual({ ok: true, id: "5a869a2f-aaaa" });
  });

  it("refuses an ambiguous prefix instead of sending to several agents", () => {
    const res = resolveSendTargetAgent(AGENTS, "5a86");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.status).toBe(409);
    expect(res.candidates).toHaveLength(2);
  });

  it("does not reach archived or unknown agents", () => {
    expect(resolveSendTargetAgent(AGENTS, "dead0000-dddd")).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(resolveSendTargetAgent(AGENTS, "montre")).toMatchObject({ ok: false, status: 404 });
  });
});
