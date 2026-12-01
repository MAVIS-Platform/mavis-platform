const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeHtmlForSearch(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&([a-z]+);/gi, (full, name: string) => NAMED_HTML_ENTITIES[name.toLowerCase()] ?? full);
}

function normalizePlain(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalizes text for case-insensitive and Vietnamese diacritics-insensitive search.
 * Strips HTML tags first so markup tokens never cause false-positive search matches.
 */
export function normalizeSearchText(value: string | null | undefined): string {
  if (!value) return "";
  return normalizePlain(decodeHtmlForSearch(value));
}

/**
 * Checks whether every whitespace-separated search token appears across the given fields.
 */
export function matchesSearchQuery(
  query: string | null | undefined,
  fields: ReadonlyArray<string | null | undefined>,
): boolean {
  if (!query || !query.trim()) return true;
  const normalizedQuery = normalizePlain(query);
  if (!normalizedQuery) return false;
  const haystack = fields.map((field) => normalizeSearchText(field)).filter(Boolean).join(" ");
  if (!haystack) return false;
  return normalizedQuery.split(" ").every((token) => haystack.includes(token));
}
