import type { WorkspaceTabTarget } from "@/workspace-tabs/model";

/**
 * The homelab fork browses workspaces for files and docs, not for review: git views (Changes,
 * diffs, commits, pull requests) stay hidden even in a git checkout.
 */
export const FORK_GIT_UI_ENABLED = false;

const GIT_TAB_KINDS: ReadonlySet<WorkspaceTabTarget["kind"]> = new Set([
  "changes_tree",
  "working_diff",
  "commit_diff",
  "pull_request",
]);

/** A tab that only shows git state; the fork closes these when git views are hidden. */
export function isGitWorkspaceTab(target: WorkspaceTabTarget): boolean {
  return GIT_TAB_KINDS.has(target.kind);
}

/**
 * The composer's dictation and realtime voice mode buttons give way to one Assistant button that
 * drives the LFM3 hands-free assistant, with its card above the input (homelab/lfm3-assistant-card).
 * Long-pressing the Assistant button still starts the old dictation.
 * 07/12 : OFF, Julien laisse tomber LFM3 pour l'instant (serveur de blade arrêté depuis le 05/12) : les boutons
 * d'origine (dictée, mode vocal) reviennent ; le code LFM3 reste pour une reprise éventuelle.
 */
export const FORK_VOICE_ASSISTANT_IN_COMPOSER = false;
