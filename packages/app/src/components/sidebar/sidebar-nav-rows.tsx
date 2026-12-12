import { router, usePathname } from "expo-router";
import Cpu from "lucide-react-native/icons/cpu";
import Inbox from "lucide-react-native/icons/inbox";
import { useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { SidebarHeaderRow } from "@/components/sidebar/sidebar-header-row";
import { useAggregatedAgents } from "@/hooks/use-aggregated-agents";
import { PluginSidebarItem } from "@/plugins/sidebar-items";
import { canCreateWorktreeForProjectKind } from "@/projects/host-projects";
import { selectHostFeature } from "@/runtime/host-features";
import {
  builtinSidebarNavLabelKey,
  shownSidebarItems,
  useSidebarArrangement,
} from "@/sidebar-nav";
import { useActiveWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { useSessionStore } from "@/stores/session-store";
import { selectWorkspace } from "@/stores/session-store-hooks/selectors";
import {
  buildInboxRoute,
  buildNewWorkspaceRoute,
  buildTeamRoute,
} from "@/utils/host-routes";

interface SidebarNavRowProps {
  onBeforeNavigate?: () => void;
}

interface SidebarNavRowsProps extends SidebarNavRowProps {
  /** Style for the group wrapper, which the sidebar owns. */
  style?: StyleProp<ViewStyle>;
}

/** The top-level plugin items the user keeps visible, in display order. */
export function useVisibleSidebarNavItems() {
  const { arrangement } = useSidebarArrangement("wide");
  return useMemo(() => shownSidebarItems(arrangement.header), [arrangement]);
}

/**
 * Top-level sidebar plugin navigation, ordered and filtered by the user's
 * `sidebarNavItems` preference. Renders nothing — not even the group wrapper —
 * when no plugin items are visible.
 */
export function SidebarNavRows({ style, onBeforeNavigate }: SidebarNavRowsProps) {
  const visibleItems = useVisibleSidebarNavItems();
  const groupRef = useRef<View | null>(null);

  return (
    <View ref={groupRef} collapsable={false} style={style}>
      <SidebarInboxRow onBeforeNavigate={onBeforeNavigate} />
      <SidebarTeamRow onBeforeNavigate={onBeforeNavigate} />
      {visibleItems.map((item) => (
        <PluginSidebarItem
          key={item.key}
          group={item.group}
          section="header"
          fallbackAnchorRef={groupRef}
          onBeforeNavigate={onBeforeNavigate}
        />
      ))}
    </View>
  );
}

export function resolveOpenNewWorkspaceRoute(
  sessionState: ReturnType<typeof useSessionStore.getState>,
  serverId: string | null,
  workspaceId: string | null,
) {
  if (!serverId) {
    return buildNewWorkspaceRoute();
  }

  const activeWorkspace = selectWorkspace(sessionState, serverId, workspaceId);
  const supportsWorkspaceMultiplicity = selectHostFeature(
    sessionState,
    serverId,
    "workspaceMultiplicity",
  );
  const canUseActiveWorkspaceContext = Boolean(
    activeWorkspace &&
    (supportsWorkspaceMultiplicity || canCreateWorktreeForProjectKind(activeWorkspace.projectKind)),
  );

  return buildNewWorkspaceRoute(
    activeWorkspace && canUseActiveWorkspaceContext
      ? {
          serverId,
          sourceDirectory: activeWorkspace.projectRootPath,
          projectId: activeWorkspace.projectId,
        }
      : { serverId },
  );
}

/** Opens New workspace, in the active workspace's project when its host can make another one. */
export function useOpenNewWorkspace(onBeforeNavigate?: () => void): () => void {
  const activeWorkspaceSelection = useActiveWorkspaceSelection();
  const activeWorkspaceServerId = activeWorkspaceSelection?.serverId ?? null;
  const activeWorkspaceId = activeWorkspaceSelection?.workspaceId ?? null;

  return useCallback(() => {
    onBeforeNavigate?.();
    router.navigate(
      resolveOpenNewWorkspaceRoute(
        useSessionStore.getState(),
        activeWorkspaceServerId,
        activeWorkspaceId,
      ),
    );
  }, [activeWorkspaceId, activeWorkspaceServerId, onBeforeNavigate]);
}
export function SidebarInboxRow({ onBeforeNavigate }: SidebarNavRowProps) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const { agents } = useAggregatedAgents({ includeArchived: false });
  const handlePress = useCallback(() => {
    onBeforeNavigate?.();
    router.push(buildInboxRoute());
  }, [onBeforeNavigate]);

  const { permCount, runningCount } = useMemo(() => {
    let perms = 0;
    let running = 0;
    for (const agent of agents) {
      perms += agent.pendingPermissionCount ?? 0;
      if (agent.turn.phase === "open" || agent.status === "running") {
        running += 1;
      }
    }
    return { permCount: perms, runningCount: running };
  }, [agents]);

  const badge = useMemo(() => {
    if (permCount > 0) {
      return (
        <View style={styles.badgeDanger}>
          <Text style={styles.badgeDangerText}>{permCount}</Text>
        </View>
      );
    }
    if (runningCount > 0) {
      return (
        <View style={styles.badgeOk}>
          <Text style={styles.badgeOkText}>{runningCount}</Text>
        </View>
      );
    }
    return null;
  }, [permCount, runningCount]);

  return (
    <SidebarHeaderRow
      icon={Inbox}
      label={t(builtinSidebarNavLabelKey("inbox"))}
      onPress={handlePress}
      isActive={pathname === "/inbox"}
      testID="sidebar-inbox"
      variant="compact"
      trailing={badge}
    />
  );
}

export function SidebarTeamRow({ onBeforeNavigate }: SidebarNavRowProps) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const handlePress = useCallback(() => {
    onBeforeNavigate?.();
    router.push(buildTeamRoute());
  }, [onBeforeNavigate]);

  return (
    <SidebarHeaderRow
      icon={Cpu}
      label={t(builtinSidebarNavLabelKey("team"))}
      onPress={handlePress}
      isActive={pathname === "/team"}
      testID="sidebar-team"
      variant="compact"
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  badgeDanger: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.statusDangerTint,
    borderWidth: 1,
    borderColor: theme.colors.statusDanger,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeDangerText: {
    fontSize: 10,
    fontFamily: theme.fontFamily.mono,
    fontWeight: theme.fontWeight.bold,
    color: theme.colors.statusDanger,
  },
  badgeOk: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.statusSuccessTint,
    borderWidth: 1,
    borderColor: theme.colors.statusSuccess,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeOkText: {
    fontSize: 10,
    fontFamily: theme.fontFamily.mono,
    fontWeight: theme.fontWeight.bold,
    color: theme.colors.statusSuccess,
  },
}));
