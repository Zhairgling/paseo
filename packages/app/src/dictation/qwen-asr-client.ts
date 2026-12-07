import { Buffer } from "buffer";

export const BLADE_QWEN_ASR_URL = "http://100.67.68.24:18991";
export const QWEN_ASR_SAMPLE_RATE = 16_000;
export const DEFAULT_QWEN_ASR_TIMEOUT_MS = 8_000;

const QWEN_HEADER_RE = /^\s*(?:language\s+[A-Za-z]+)?\s*(?:<asr_text>)?\s*/;

/**
 * Returns true if `text` contains CJK ideographs or fullwidth forms,
 * which Qwen3-ASR sometimes hallucinates on silence or noise.
 */
export function containsCjkIdeograph(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code >= 0x3000 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef)) {
      return true;
    }
  }
  return false;
}

/**
 * Strips the `language French<asr_text>` prefix from Qwen3-ASR output
 * and rejects CJK hallucinations.
 */
export function cleanQwenAsrOutput(raw: string): { text: string; rejectedCjk: boolean } {
  const cleaned = raw.replace(QWEN_HEADER_RE, "").trim();
  if (containsCjkIdeograph(cleaned)) {
    return { text: "", rejectedCjk: true };
  }
  return { text: cleaned, rejectedCjk: false };
}

/**
 * Encodes 16-bit signed mono PCM samples into a RIFF/WAVE base64 string.
 */
export function encodePcm16ToWavBase64(
  pcm16: Int16Array,
  sampleRate = QWEN_ASR_SAMPLE_RATE,
): string {
  const dataByteLength = pcm16.length * 2;
  const wav = new Uint8Array(44 + dataByteLength);
  const view = new DataView(wav.buffer);

  // "RIFF"
  view.setUint32(0, 0x52494646, false);
  view.setUint32(4, 36 + dataByteLength, true);
  // "WAVE"
  view.setUint32(8, 0x57415645, false);
  // "fmt "
  view.setUint32(12, 0x666d7420, false);
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  // "data"
  view.setUint32(36, 0x64617461, false);
  view.setUint32(40, dataByteLength, true);

  // Copy samples as little-endian int16.
  const srcBytes = new Uint8Array(pcm16.buffer, pcm16.byteOffset, dataByteLength);
  wav.set(srcBytes, 44);

  return Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength).toString("base64");
}

/**
 * Decodes a base64 PCM16 little-endian buffer into an Int16Array.
 */
export function decodeBase64Pcm16(base64Pcm: string): Int16Array {
  const bytes = Buffer.from(base64Pcm, "base64");
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = bytes.readInt16LE(i * 2);
  }
  return out;
}

export interface QwenAsrTranscribeOptions {
  baseUrl?: string;
  language?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class QwenAsrError extends Error {
  readonly kind: "network" | "timeout" | "http" | "cjk_hallucination" | "aborted";
  readonly statusCode?: number;

  constructor(kind: QwenAsrError["kind"], message: string, statusCode?: number) {
    super(message);
    this.name = "QwenAsrError";
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

function linkAbortSignals(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new QwenAsrError("timeout", "Délai dépassé pour le serveur de dictée."));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

/**
 * Sends a 16 kHz mono PCM16 audio buffer to Qwen3-ASR llama-server and returns cleaned text.
 */
export async function transcribeQwenAsr(
  pcm16: Int16Array,
  options: QwenAsrTranscribeOptions = {},
): Promise<string> {
  if (pcm16.length === 0) {
    return "";
  }

  const baseUrl = (options.baseUrl ?? BLADE_QWEN_ASR_URL).replace(/\/+$/, "");
  const language = options.language?.trim() || "French";
  const timeoutMs = options.timeoutMs ?? DEFAULT_QWEN_ASR_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  const wavBase64 = encodePcm16ToWavBase64(pcm16, QWEN_ASR_SAMPLE_RATE);
  const { signal, cleanup, didTimeout } = linkAbortSignals(options.signal, timeoutMs);

  try {
    const response = await fetchImpl(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          {
            role: "user",
            content: [
              {
                type: "input_audio",
                input_audio: { data: wavBase64, format: "wav" },
              },
            ],
          },
          {
            role: "assistant",
            content: `language ${language}<asr_text>`,
          },
        ],
        temperature: 0.0,
        max_tokens: 512,
      }),
      signal,
    });

    if (!response.ok) {
      throw new QwenAsrError(
        "http",
        `Erreur HTTP ${response.status} du serveur ASR`,
        response.status,
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const raw = payload.choices?.[0]?.message?.content ?? "";
    const cleaned = cleanQwenAsrOutput(raw);
    if (cleaned.rejectedCjk) {
      throw new QwenAsrError("cjk_hallucination", "Hallucination CJK rejetée");
    }
    return cleaned.text;
  } catch (error) {
    if (error instanceof QwenAsrError) {
      throw error;
    }
    if (didTimeout()) {
      throw new QwenAsrError("timeout", "La Blade met trop de temps à répondre.");
    }
    if (options.signal?.aborted) {
      throw new QwenAsrError("aborted", "Requête de dictée annulée.");
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new QwenAsrError("network", `Serveur de dictée injoignable (${detail})`);
  } finally {
    cleanup();
  }
}

/**
 * Checks whether the Blade Qwen3-ASR server `/health` endpoint responds OK.
 */
export async function checkQwenAsrHealth(
  options: { baseUrl?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<boolean> {
  const baseUrl = (options.baseUrl ?? BLADE_QWEN_ASR_URL).replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 2_500;
  const fetchImpl = options.fetchImpl ?? fetch;
  const { signal, cleanup } = linkAbortSignals(undefined, timeoutMs);

  try {
    const response = await fetchImpl(`${baseUrl}/health`, { method: "GET", signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    cleanup();
  }
}
