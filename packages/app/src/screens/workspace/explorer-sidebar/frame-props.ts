import type { ReactNode } from "react";

export interface ExplorerFrameProps {
  children: ReactNode;
  persistenceKey: string;
  isWorkspaceActive: boolean;
  fullscreen?: boolean;
  surfaceColor?: string;
}
