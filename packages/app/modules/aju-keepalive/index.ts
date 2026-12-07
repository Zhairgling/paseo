import { NativeModule, requireOptionalNativeModule } from "expo-modules-core";

export interface KeepaliveTickEvent {
  timestamp: number;
}

// oxlint-disable-next-line typescript/consistent-type-definitions -- expo EventsMap requires an implicit index signature from a type alias
type AjuKeepaliveEvents = {
  onKeepaliveTick: (event: KeepaliveTickEvent) => void;
};

declare class AjuKeepaliveNativeModule extends NativeModule<AjuKeepaliveEvents> {
  startService(): boolean;
  stopService(): boolean;
  isServiceRunning(): boolean;
  isIgnoringBatteryOptimizations(): boolean;
  requestIgnoreBatteryOptimizations(): boolean;
}

const nativeModule = requireOptionalNativeModule<AjuKeepaliveNativeModule>("AjuKeepalive");

export function getAjuKeepaliveModule(): AjuKeepaliveNativeModule | null {
  return nativeModule ?? null;
}
