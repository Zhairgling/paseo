import { describe, expect, it, vi } from "vitest";
import {
  cleanQwenAsrOutput,
  containsCjkIdeograph,
  decodeBase64Pcm16,
  encodePcm16ToWavBase64,
  QwenAsrError,
  transcribeQwenAsr,
} from "./qwen-asr-client";

describe("qwen-asr-client", () => {
  it("strips language header and <asr_text> prefix", () => {
    expect(cleanQwenAsrOutput("language French<asr_text>Bonjour tout le monde.")).toEqual({
      text: "Bonjour tout le monde.",
      rejectedCjk: false,
    });
    expect(cleanQwenAsrOutput("  <asr_text>Salut  ")).toEqual({
      text: "Salut",
      rejectedCjk: false,
    });
  });

  it("rejects CJK ideograph hallucinations", () => {
    expect(containsCjkIdeograph("你好")).toBe(true);
    expect(cleanQwenAsrOutput("language French<asr_text>谢谢观看")).toEqual({
      text: "",
      rejectedCjk: true,
    });
  });

  it("encodes PCM16 to valid 16kHz mono WAV base64 and roundtrips PCM", () => {
    const pcm = new Int16Array([0, 1200, -1200, 32767, -32768]);
    const wavB64 = encodePcm16ToWavBase64(pcm, 16000);
    const bytes = Buffer.from(wavB64, "base64");
    expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
    expect(bytes.toString("ascii", 8, 12)).toBe("WAVE");
    expect(bytes.readUInt32LE(24)).toBe(16000);
    expect(bytes.readUInt16LE(22)).toBe(1);
    expect(bytes.byteLength).toBe(44 + pcm.length * 2);

    const rawPcmB64 = Buffer.from(pcm.buffer).toString("base64");
    expect(Array.from(decodeBase64Pcm16(rawPcmB64))).toEqual(Array.from(pcm));
  });

  it("calls llama-server chat/completions and returns cleaned text", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "language French<asr_text>Bonjour Julien." } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const text = await transcribeQwenAsr(new Int16Array([500, -500]), {
      baseUrl: "http://100.67.68.24:18991",
      fetchImpl: fetchMock,
    });

    expect(text).toBe("Bonjour Julien.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://100.67.68.24:18991/v1/chat/completions");
    const parsedBody = JSON.parse(String(init?.body)) as {
      messages: Array<{ role: string; content: unknown }>;
      temperature: number;
    };
    expect(parsedBody.temperature).toBe(0);
    expect(parsedBody.messages[1]).toEqual({
      role: "assistant",
      content: "language French<asr_text>",
    });
  });

  it("throws QwenAsrError on CJK hallucination or HTTP failure", async () => {
    const cjkFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "language French<asr_text>嗯" } }],
        }),
        { status: 200 },
      ),
    );
    await expect(
      transcribeQwenAsr(new Int16Array([100]), { fetchImpl: cjkFetch }),
    ).rejects.toMatchObject({ name: "QwenAsrError", kind: "cjk_hallucination" });

    const errFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("err", { status: 503 }));
    await expect(
      transcribeQwenAsr(new Int16Array([100]), { fetchImpl: errFetch }),
    ).rejects.toBeInstanceOf(QwenAsrError);
  });

  it("sends vocabulary as system message and retries without context on echo", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "language French<asr_text>Iris, Ajubis, AjuCode, Paseo, Blade",
                },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "language French<asr_text>Je ne sais pas." } }],
          }),
          { status: 200 },
        ),
      );

    const text = await transcribeQwenAsr(new Int16Array([500, -500]), {
      vocabulary: "Iris, Ajubis, AjuCode, Paseo, Blade, EVO",
      fetchImpl: fetchMock,
    });

    expect(text).toBe("Je ne sais pas.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    expect(firstBody.messages[0]).toEqual({
      role: "system",
      content: "Iris, Ajubis, AjuCode, Paseo, Blade, EVO",
    });
    expect(secondBody.messages[0].role).toBe("user");
  });

  it("does not treat a normal sentence with vocabulary words as an echo", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  "language French<asr_text>Compile l'APK avec adb et teste Qwen sur la Blade.",
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const text = await transcribeQwenAsr(new Int16Array([500, -500]), {
      vocabulary: "Iris, Ajubis, AjuCode, Paseo, Blade, EVO, adb, APK, Qwen",
      fetchImpl: fetchMock,
    });

    expect(text).toBe("Compile l'APK avec adb et teste Qwen sur la Blade.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
