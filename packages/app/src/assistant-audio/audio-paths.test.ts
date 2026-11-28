import { describe, expect, it } from "vitest";
import {
  audioPathKey,
  extractAudioPaths,
  isAudioFilePath,
  requestAudioPlay,
  subscribeAudioPlayRequests,
} from "./audio-paths";

describe("audio paths in replies", () => {
  it("finds audio paths in prose, code spans and lists, once each", () => {
    const text = [
      "Écoute `lfm3-audio-rust-poc/ecoute/1-avant-S2S-bonjour.wav` puis",
      "- lfm3-audio-rust-poc/ecoute/1-apres-FR-bonjour.wav, et (./voix.MP3).",
      "Encore `lfm3-audio-rust-poc/ecoute/1-avant-S2S-bonjour.wav`.",
      "Aussi /tmp/x.flac et ~/son.ogg et ecoute/réponse.wav",
    ].join("\n");
    expect(extractAudioPaths(text)).toEqual([
      "lfm3-audio-rust-poc/ecoute/1-avant-S2S-bonjour.wav",
      "lfm3-audio-rust-poc/ecoute/1-apres-FR-bonjour.wav",
      "./voix.MP3",
      "/tmp/x.flac",
      "~/son.ogg",
      "ecoute/réponse.wav",
    ]);
  });

  it("ignores URLs, other files and words that only contain an audio extension", () => {
    expect(
      extractAudioPaths("https://x.org/a.wav README.md wavfile.wavx notes.wav.md mp3"),
    ).toEqual([]);
  });

  it("recognizes audio files by extension", () => {
    expect(isAudioFilePath("ecoute/reply.WAV")).toBe(true);
    expect(isAudioFilePath("reply.m4a?raw")).toBe(true);
    expect(isAudioFilePath("README.md")).toBe(false);
    expect(isAudioFilePath(".wav")).toBe(false);
  });

  it("routes a play request to the latest player of the file", () => {
    const calls: string[] = [];
    const key = audioPathKey("./ecoute/a.wav");
    const offFirst = subscribeAudioPlayRequests(key, () => calls.push("first"));
    const offSecond = subscribeAudioPlayRequests(key, () => calls.push("second"));
    expect(requestAudioPlay("ecoute/a.wav")).toBe(true);
    offSecond();
    expect(requestAudioPlay("ecoute/a.wav")).toBe(true);
    offFirst();
    expect(requestAudioPlay("ecoute/a.wav")).toBe(false);
    expect(calls).toEqual(["second", "first"]);
  });
});
