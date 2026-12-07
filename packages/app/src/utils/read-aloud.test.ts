import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockSpeechSpeak,
  mockSpeechStop,
  mockNativeSpeak,
  mockNativeStopSpeaking,
  mockPrepareSpeechText,
  mockPreloadModel,
  mockResolveActiveOnDeviceTts,
  mockTrackUsageEvent,
} = vi.hoisted(() => ({
  mockSpeechSpeak: vi.fn(),
  mockSpeechStop: vi.fn(),
  mockNativeSpeak: vi.fn(),
  mockNativeStopSpeaking: vi.fn(),
  mockPrepareSpeechText: vi.fn((text: string) => text),
  mockPreloadModel: vi.fn(() => Promise.resolve(true)),
  mockResolveActiveOnDeviceTts: vi.fn(),
  mockTrackUsageEvent: vi.fn(),
}));

vi.mock("expo-speech", () => ({
  speak: mockSpeechSpeak,
  stop: mockSpeechStop,
}));

vi.mock("@/homelab/usage-stats", () => ({
  trackUsageEvent: mockTrackUsageEvent,
}));

vi.mock("@/stores/ondevice-speech-store", () => ({
  resolveActiveOnDeviceTts: mockResolveActiveOnDeviceTts,
  useOnDeviceSpeechStore: {
    getState: () => ({}),
    subscribe: () => () => {},
  },
}));

vi.mock("../../modules/aju-ondevice-speech", () => ({
  getOnDeviceSpeechModule: () => ({
    prepareSpeechText: mockPrepareSpeechText,
    preloadModel: mockPreloadModel,
    speak: mockNativeSpeak,
    stopSpeaking: mockNativeStopSpeaking,
  }),
}));

import {
  isReadAloudActive,
  prepareTextForSpeech,
  registerBeforeReadAloudListener,
  startReadAloud,
  stopReadAloud,
  toggleReadAloud,
} from "./read-aloud";

describe("read-aloud", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stopReadAloud();
    vi.clearAllMocks();
    mockResolveActiveOnDeviceTts.mockReturnValue({
      engine: "pocket-fr",
      voice: "iris",
      speed: 1.15,
      lang: "fr",
    });
  });

  it("prepares speech text through native iris-texte when available", () => {
    mockPrepareSpeechText.mockReturnValueOnce("Texte préparé.");
    expect(prepareTextForSpeech("  **Texte** préparé.  ")).toBe("Texte préparé.");
    expect(mockPrepareSpeechText).toHaveBeenCalledWith("**Texte** préparé.");
  });

  it("starts on-device speech with Iris config and cancels previous playback on switch or stop", async () => {
    let resolveFirst!: (val: boolean) => void;
    mockNativeSpeak.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const beforeListener = vi.fn();
    const unregister = registerBeforeReadAloudListener(beforeListener);

    startReadAloud("msg-1", "Bonjour Julien.");
    expect(beforeListener).toHaveBeenCalledTimes(1);
    expect(isReadAloudActive()).toBe(true);
    expect(mockNativeStopSpeaking).toHaveBeenCalledTimes(1);
    expect(mockNativeSpeak).toHaveBeenCalledWith("Bonjour Julien.", {
      engine: "pocket-fr",
      voice: "iris",
      speed: 1.15,
      lang: "fr",
    });

    // Switching to another message stops the active one and starts the new one
    let resolveSecond!: (val: boolean) => void;
    mockNativeSpeak.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveSecond = resolve;
        }),
    );
    toggleReadAloud("msg-2", "Deuxième message.");
    expect(mockNativeStopSpeaking).toHaveBeenCalledTimes(2);
    expect(mockNativeSpeak).toHaveBeenCalledTimes(2);
    expect(isReadAloudActive()).toBe(true);

    // Resolving the stale first promise does not clear msg-2
    resolveFirst(true);
    await Promise.resolve();
    expect(isReadAloudActive()).toBe(true);

    // Toggling the active message stops it immediately
    toggleReadAloud("msg-2", "Deuxième message.");
    expect(mockNativeStopSpeaking).toHaveBeenCalledTimes(3);
    expect(isReadAloudActive()).toBe(false);

    resolveSecond(true);
    await Promise.resolve();
    unregister();
  });

  it("falls back to expo-speech when on-device TTS is disabled (system mode)", () => {
    mockResolveActiveOnDeviceTts.mockReturnValue(null);
    startReadAloud("msg-sys", "Lecture système.");
    expect(mockNativeSpeak).not.toHaveBeenCalled();
    expect(mockSpeechSpeak).toHaveBeenCalledWith(
      "Lecture système.",
      expect.objectContaining({ language: "fr-FR", rate: 1.15 }),
    );
    stopReadAloud();
    expect(mockSpeechStop).toHaveBeenCalled();
  });
});
