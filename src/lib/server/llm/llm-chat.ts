/**
 * `llm-chat` (#2341) — serverns enda POST-yta mot den OpenAI-kompatibla
 * chat-endpointen (ollama via docker-`--profile llm`, eller en hostad tjänst).
 * Utbruten ur dokumentklassningen (#518 Fas 3) så att klassningen och
 * felloggens nattext (ADR 0043) delar samma anrop och samma konfiguration
 * (ADR 0027).
 *
 * Fail-soft: nät-, HTTP- och parsefel ger `null`, och anroparen faller tillbaka.
 */

export interface LlmConfig {
  /** OpenAI-kompatibel bas-URL, t.ex. `http://ollama:11434/v1`. */
  endpoint: string;
  /** Modellnamn, t.ex. `llama3.2`. */
  model: string;
  /** Valfri API-nyckel (hostade tjänster). Ollama lokalt behöver ingen. */
  apiKey?: string;
}

/** `fetch` eller en fejk i testerna. */
export type LlmFetch = (input: string, init: RequestInit) => Promise<Response>;

/** Ett chat-anrop: systemprompt + användarprompt → svarets text, eller `null`. */
export type LlmChat = (system: string, user: string) => Promise<string | null>;

/** Läs LLM-konfig ur env. Saknas endpoint/model → undefined (ingen server-LLM). */
export function loadLlmConfigFromEnv(env: Record<string, string | undefined> = process.env): LlmConfig | undefined {
  const endpoint = env.AVA_LLM_ENDPOINT?.trim();
  const model = env.AVA_LLM_MODEL?.trim();
  if (!endpoint || !model) return undefined;
  const key = env.AVA_LLM_API_KEY?.trim();
  return key ? { endpoint, model, apiKey: key } : { endpoint, model };
}

/**
 * POST:a en chat-completion (system + user) och returnera svaret som text.
 * null vid nät-/HTTP-/parse-fel.
 */
async function chat(config: LlmConfig, doFetch: LlmFetch, system: string, user: string): Promise<string | null> {
  try {
    const res = await doFetch(`${config.endpoint.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        stream: false,
        temperature: 0,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return body.choices?.[0]?.message?.content ?? null;
  } catch {
    return null; // nät-/parse-fel → anroparen faller tillbaka
  }
}

/** Bygg ett chat-anrop bundet till `config` (och `opts.fetch`, annars den globala). */
export function createLlmChat(config: LlmConfig, opts: { fetch?: LlmFetch } = {}): LlmChat {
  const doFetch: LlmFetch = opts.fetch ?? ((url, init) => fetch(url, init));
  return (system, user) => chat(config, doFetch, system, user);
}
