import { foldDiacritics } from "./fold.js";

const MAX_TERMS = 20;
/** Fewer matching trigrams than this share of a term's trigrams is noise, not a typo. */
export const TRIGRAM_MIN_COVERAGE = 0.5;

/** Folds diacritics and case: the form both indexes and queries use. */
export function normalizeText(text: string): string {
  return foldDiacritics(text).toLowerCase();
}

/** Query terms: normalised words, unique, at most 20. */
export function parseQuery(query: string): string[] {
  const terms = normalizeText(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
  return [...new Set(terms)].slice(0, MAX_TERMS);
}

/**
 * Prefix used for inflected forms: "rabat" -> "raba", "faktury" -> "faktu".
 * Short words are matched exactly.
 */
export function stemPrefix(term: string): string | undefined {
  const chars = [...term];
  if (chars.length < 4) return undefined;
  return chars.slice(0, Math.max(4, chars.length - 2)).join("");
}

export function trigramsOf(term: string): string[] {
  const chars = [...term];
  const out = new Set<string>();
  for (let i = 0; i + 3 <= chars.length; i++) out.add(chars.slice(i, i + 3).join(""));
  return [...out];
}

/** Best share of any term's trigrams found in text (already normalised). */
export function trigramCoverage(terms: readonly string[], text: string): number {
  let best = 0;
  for (const term of terms) {
    const grams = trigramsOf(term);
    if (grams.length === 0) continue;
    const hit = grams.filter((g) => text.includes(g)).length;
    best = Math.max(best, hit / grams.length);
  }
  return best;
}

/** FTS5 expression for the word index: exact word or its stem prefix, any term. */
export function wordMatchExpression(terms: readonly string[]): string | undefined {
  const parts = terms.map((t) => {
    const stem = stemPrefix(t);
    return stem === undefined ? `"${t}"` : `("${t}" OR "${stem}"*)`;
  });
  return parts.length > 0 ? parts.join(" OR ") : undefined;
}

/** FTS5 expression for the trigram index: any trigram of any term. */
export function trigramMatchExpression(terms: readonly string[]): string | undefined {
  const grams = [...new Set(terms.flatMap(trigramsOf))];
  return grams.length > 0
    ? grams.map((g) => `"${g.replaceAll('"', '""')}"`).join(" OR ")
    : undefined;
}

/** Reciprocal Rank Fusion: score(d) = sum over lists of 1 / (k + rank). */
export function reciprocalRankFusion(
  lists: readonly (readonly string[])[],
  k = 60,
): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, index) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1));
    });
  }
  return scores;
}

/** A short excerpt around the first match in the body, or the description. */
export function makeSnippet(
  terms: readonly string[],
  body: string,
  description: string | undefined,
  width = 200,
): string {
  // Fold per code point so positions map back to the original text.
  let folded = "";
  const origin: number[] = [];
  let offset = 0;
  for (const ch of body) {
    const f = normalizeText(ch);
    for (let i = 0; i < f.length; i++) origin.push(offset);
    folded += f;
    offset += ch.length;
  }
  let pos = -1;
  for (const term of terms) {
    for (const needle of [term, stemPrefix(term)]) {
      if (needle === undefined) continue;
      const at = folded.indexOf(needle);
      if (at >= 0 && (pos < 0 || at < pos)) pos = at;
    }
  }
  const clean = (s: string) => s.replace(/\s+/g, " ").trim();
  if (pos < 0) {
    const fallback = description ?? body;
    const text = clean(fallback);
    return text.length > width ? `${text.slice(0, width).trimEnd()}…` : text;
  }
  const at = origin[pos] ?? 0;
  let start = Math.max(0, at - Math.floor(width / 3));
  let end = Math.min(body.length, start + width);
  if (start > 0) {
    const space = body.indexOf(" ", start);
    if (space >= 0 && space < at) start = space + 1;
  }
  if (end < body.length) {
    const space = body.lastIndexOf(" ", end);
    if (space > at) end = space;
  }
  return `${start > 0 ? "…" : ""}${clean(body.slice(start, end))}${end < body.length ? "…" : ""}`;
}
