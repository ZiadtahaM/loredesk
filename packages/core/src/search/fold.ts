// Letters that Unicode does not decompose into base letter + mark.
const SPECIAL: Record<string, string> = {
  ł: "l",
  Ł: "L",
  đ: "d",
  Đ: "D",
  ø: "o",
  Ø: "O",
  ß: "ss",
  æ: "ae",
  Æ: "AE",
  œ: "oe",
  Œ: "OE",
  ı: "i",
  þ: "th",
  Þ: "TH",
};
const SPECIAL_RE = new RegExp(`[${Object.keys(SPECIAL).join("")}]`, "g");

/**
 * Removes diacritics so "Łódź" matches "lodz". Applied to both indexed text and
 * queries; SQLite's tokenizers alone do not fold letters like "ł".
 */
export function foldDiacritics(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(SPECIAL_RE, (ch) => SPECIAL[ch] ?? ch);
}
