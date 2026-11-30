/**
 * `createOllamaClassifier` (#518 Fas 3) — server-side dokumentklassificering
 * mot en OpenAI-kompatibel chat-endpoint (ollama via docker-`--profile llm`).
 *
 * Ingen klient-LLM, ingen modell-nedladdning hos användaren: servern frågar
 * sin egen ollama. Fail-soft hela vägen — för kort text, nät-fel, oväntat svar
 * eller okänd kategori → null, och segmenteringen (#1220) faller tillbaka på
 * rubrikheuristik/filnamn. Klassificeraren anropas per kandidat-startsida i
 * ett sammansatt dokument, inte per dokument.
 */

import { KIND_DESCRIPTIONS, KNOWN_KINDS, type DocumentKind, isDocumentKind } from "@/lib/shared/document-kind";
import { createLlmChat, type LlmChat, type LlmConfig, type LlmFetch } from "./llm-chat";

/** Min antal tecken text för att ens fråga LLM:en (annars heuristik). */
const MIN_TEXT = 50;
const MAX_TEXT = 6000;

/** Hela ord (koderna är ASCII) — "DOM" ska inte träffa i "DOMSTOL". */
const KIND_WORDS = new RegExp(`\\b(${KNOWN_KINDS.join("|")})\\b`);

/**
 * Den kategori LLM-svaret nämner FÖRST (#1220). Tidigare vann den som låg
 * först i `KNOWN_KINDS` var den än stod i svaret — fel när modellen räknar
 * upp flera ("DOM, inte STAMNING" blev STAMNING).
 */
export function matchKind(raw: string): DocumentKind | null {
  const first = KIND_WORDS.exec(raw.toUpperCase())?.[1];
  return isDocumentKind(first) ? first : null;
}

/** "KOD = beskrivning" per rad (#1156 — koderna ensamma räckte inte för en liten modell). */
const KIND_LINES = KNOWN_KINDS.map((k) => `${k} = ${KIND_DESCRIPTIONS[k]}`).join("\n");

/** Klassificera till EN kategori; null vid fel/okänt svar. */
async function askOllama(chat: LlmChat, text: string): Promise<DocumentKind | null> {
  const out = await chat(
    "Du klassificerar svenska juridiska dokument. Svara med EXAKT EN kategorikod och inget annat.",
    `Kategorier:\n${KIND_LINES}\n\nSvara med EN kod (ordet före =), t.ex. DOM. Ange aldrig flera koder.\n\nDokument:\n"""${text.slice(0, MAX_TEXT)}"""`,
  );
  return out ? matchKind(out) : null;
}

/**
 * De av byråns egna typer som LLM:en nämner (skiftlägesokänslig
 * delsträngsmatchning mot listan). Garanterar resultat ⊆ listan
 * (hallucinationer filtreras bort), i listans ordning.
 */
function matchKinds(raw: string, vocabulary: readonly string[]): string[] {
  const upper = raw.toUpperCase();
  return vocabulary.filter((kind) => kind.trim() !== "" && upper.includes(kind.toUpperCase()));
}

/**
 * Bygg en del-klassificerare bunden till `config` (#1220). Returnerar
 * `(text) → DocumentKind | null` som segmenteringen matar med texten för en
 * kandidat-startsida. Fail-soft: kort text / LLM-miss → null (anroparen
 * faller tillbaka på rubrikheuristik/filnamn).
 */
export function createOllamaPartClassifier(
  config: LlmConfig,
  opts: { fetch?: LlmFetch } = {},
): (text: string) => Promise<DocumentKind | null> {
  const chat = createLlmChat(config, opts);
  return async (text: string): Promise<DocumentKind | null> => {
    if (text.trim().length < MIN_TEXT) return null;
    return askOllama(chat, text);
  };
}

/**
 * Bygg en förslagare av byråns egna dokumenttyper (ADR 0038, tidigare taggar
 * #621 B2). Returnerar `(text, vocabulary) → string[]`, en DELMÄNGD av byråns
 * egna typer. Fail-soft: tom lista / för kort text / LLM-fel → tom lista.
 * Resultatet är garanterat ⊆ listan.
 */
export function createOllamaKindSuggester(
  config: LlmConfig,
  opts: { fetch?: LlmFetch } = {},
): (text: string, vocabulary: readonly string[]) => Promise<string[]> {
  const chat = createLlmChat(config, opts);
  return async (text: string, vocabulary: readonly string[]): Promise<string[]> => {
    if (vocabulary.length === 0 || text.trim().length < MIN_TEXT) return [];
    const out = await chat(
      "Du typar svenska juridiska dokument. Välj BARA bland de givna dokumenttyperna. Svara med en kommaseparerad lista (eller tomt om ingen passar).",
      `Giltiga dokumenttyper: ${vocabulary.join(", ")}.\nVilka av dessa passar dokumentet? Hitta inte på egna.\n\nDokument:\n"""${text.slice(0, MAX_TEXT)}"""`,
    );
    return out ? matchKinds(out, vocabulary) : [];
  };
}
