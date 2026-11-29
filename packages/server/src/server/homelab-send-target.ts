/**
 * `POST /api/homelab/send` with an `agentId` reaches that agent only. Before, the field was
 * ignored and the prompt went to every running agent of the default folder.
 */
export interface SendTargetAgent {
  id?: string;
  title?: string;
  archivedAt?: string | null;
  lastStatus?: string;
}

export type SendTargetResolution =
  | { ok: true; id: string }
  | { ok: false; status: 404 | 409; error: string; candidates: string[] };

export function resolveSendTargetAgent(
  agents: readonly SendTargetAgent[],
  agentId: string,
): SendTargetResolution {
  const wanted = agentId.trim();
  const live = agents.filter(
    (a): a is SendTargetAgent & { id: string } =>
      Boolean(a.id) && !a.archivedAt && a.lastStatus !== "archived" && a.lastStatus !== "closed",
  );
  const exact = live.find((a) => a.id === wanted);
  if (exact) return { ok: true, id: exact.id };
  const byPrefix = wanted ? live.filter((a) => a.id.startsWith(wanted)) : [];
  if (byPrefix.length === 1) return { ok: true, id: byPrefix[0].id };
  if (byPrefix.length > 1) {
    return {
      ok: false,
      status: 409,
      error: `Plusieurs agents commencent par « ${wanted} »`,
      candidates: byPrefix.map((a) => a.id),
    };
  }
  return { ok: false, status: 404, error: `Agent « ${wanted} » introuvable`, candidates: [] };
}
