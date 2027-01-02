import type { MessageQuote } from "@/lib/orpc";

export const MAX_QUOTE_CHARS = 50_000;
export const MAX_QUOTES_PER_DRAFT = 12;

const STORAGE_PREFIX = "coco:draft-quotes:";

export function readSessionQuotes(sessionId: string): MessageQuote[] {
  if (!sessionId || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${sessionId}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MessageQuote =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as MessageQuote).id === "string" &&
        typeof (item as MessageQuote).sourceMessageId === "string" &&
        ((item as MessageQuote).role === "user" || (item as MessageQuote).role === "assistant") &&
        typeof (item as MessageQuote).text === "string" &&
        (item as MessageQuote).text.length > 0 &&
        (item as MessageQuote).text.length <= MAX_QUOTE_CHARS,
    );
  } catch {
    return [];
  }
}

export function writeSessionQuotes(sessionId: string, quotes: MessageQuote[]): void {
  if (!sessionId || typeof window === "undefined") return;
  try {
    const key = `${STORAGE_PREFIX}${sessionId}`;
    if (quotes.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(quotes.slice(0, MAX_QUOTES_PER_DRAFT)));
    }
  } catch {
    // Ignore storage quota or restricted environments.
  }
}
