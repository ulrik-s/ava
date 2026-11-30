/**
 * `llm-chat` (#2341): det delade chat-anropet mot den OpenAI-kompatibla
 * endpointen, och konfigen ur env (flyttad hit från klassningens test).
 */

import { afterEach, describe, expect, it, vi } from "vitest-compat";
import { createLlmChat, loadLlmConfigFromEnv, type LlmFetch } from "@/lib/server/llm/llm-chat";

const cfg = { endpoint: "http://ollama:11434/v1/", model: "llama3.2" };

function res(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), { status: ok ? 200 : 500 });
}

const answer = (content: string): Response => res({ choices: [{ message: { content } }] });

/** En fejkad fetch som sparar anropen. */
function recording(response: () => Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn: LlmFetch = (url, init) => { calls.push({ url, init }); return response(); };
  return { calls, fetchFn };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("createLlmChat", () => {
  it("POST:ar system + user till /chat/completions och ger svarets text", async () => {
    const { calls, fetchFn } = recording(() => Promise.resolve(answer("svar")));
    expect(await createLlmChat(cfg, { fetch: fetchFn })("sys", "usr")).toBe("svar");
    expect(calls).toEqual([{
      url: "http://ollama:11434/v1/chat/completions",
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "llama3.2", stream: false, temperature: 0,
          messages: [{ role: "system", content: "sys" }, { role: "user", content: "usr" }],
        }),
      },
    }]);
  });

  it("skickar Authorization när apiKey är satt", async () => {
    const { calls, fetchFn } = recording(() => Promise.resolve(answer("x")));
    await createLlmChat({ ...cfg, apiKey: "sk-1" }, { fetch: fetchFn })("s", "u");
    expect(calls[0]?.init.headers).toEqual({ "content-type": "application/json", authorization: "Bearer sk-1" });
  });

  it("HTTP-fel, nätfel och svar utan text → null", async () => {
    expect(await createLlmChat(cfg, { fetch: () => Promise.resolve(res({}, false)) })("s", "u")).toBeNull();
    expect(await createLlmChat(cfg, { fetch: () => Promise.reject(new Error("net down")) })("s", "u")).toBeNull();
    expect(await createLlmChat(cfg, { fetch: () => Promise.resolve(res({ choices: [] })) })("s", "u")).toBeNull();
  });

  it("utan fetch i opts används den globala", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer("global"));
    expect(await createLlmChat(cfg)("s", "u")).toBe("global");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("loadLlmConfigFromEnv", () => {
  it("kräver endpoint + model", () => {
    expect(loadLlmConfigFromEnv({})).toBeUndefined();
    expect(loadLlmConfigFromEnv({ AVA_LLM_ENDPOINT: "http://x/v1" })).toBeUndefined();
    expect(loadLlmConfigFromEnv({ AVA_LLM_ENDPOINT: "http://x/v1", AVA_LLM_MODEL: "m" }))
      .toEqual({ endpoint: "http://x/v1", model: "m" });
  });

  it("inkluderar apiKey när satt", () => {
    expect(loadLlmConfigFromEnv({ AVA_LLM_ENDPOINT: "http://x/v1", AVA_LLM_MODEL: "m", AVA_LLM_API_KEY: "k" }))
      .toEqual({ endpoint: "http://x/v1", model: "m", apiKey: "k" });
  });
});
