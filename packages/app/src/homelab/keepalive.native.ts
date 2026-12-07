import { AppRegistry, AppState, Platform } from "react-native";
import { getAjuKeepaliveModule } from "../../modules/aju-keepalive";
import { ensureLocalAgentNotificationsStarted } from "@/homelab/local-agent-notifications.native";
import { getHostRuntimeStore } from "@/runtime/host-runtime";

const HEADLESS_TASK_NAME = "AjuKeepaliveTask";

let headlessTaskRegistered = false;
let tickSubscription: { remove: () => void } | null = null;
let batteryPromptedThisSession = false;

function handleKeepaliveTick(): void {
  const store = getHostRuntimeStore();
  store.ensureConnectedAll({ verify: false });
  if (AppState.currentState !== "active") {
    void store.runProbeCycleNow().catch(() => {});
  }
}

export function registerKeepaliveHeadlessTask(): void {
  if (Platform.OS !== "android" || headlessTaskRegistered) return;
  headlessTaskRegistered = true;

  AppRegistry.registerHeadlessTask(HEADLESS_TASK_NAME, () => async () => {
    const store = getHostRuntimeStore();
    await store.boot().catch(() => {});
    ensureLocalAgentNotificationsStarted();
    startKeepalive();

    // Keep the headless task alive until Android stops the foreground service.
    await new Promise<void>(() => {});
  });
}

export function startKeepalive(): void {
  if (Platform.OS !== "android") return;
  const mod = getAjuKeepaliveModule();
  if (!mod) return;

  mod.startService();

  if (!batteryPromptedThisSession) {
    batteryPromptedThisSession = true;
    try {
      if (!mod.isIgnoringBatteryOptimizations()) {
        mod.requestIgnoreBatteryOptimizations();
      }
    } catch {
      // Ignore if activity context is unavailable (e.g. cold boot receiver).
    }
  }

  if (!tickSubscription) {
    tickSubscription = mod.addListener("onKeepaliveTick", () => {
      handleKeepaliveTick();
    });
  }
}

export function stopKeepalive(): void {
  if (Platform.OS !== "android") return;
  tickSubscription?.remove();
  tickSubscription = null;
  getAjuKeepaliveModule()?.stopService();
}
