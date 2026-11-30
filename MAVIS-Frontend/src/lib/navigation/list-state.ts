const STORAGE_PREFIX = "mavis:list-return-url:";

/**
 * Parses a positive 1-based page integer from a URL query value.
 */
export function parsePositiveIntParam(
  raw: string | null | undefined,
  fallback = 1,
): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

/**
 * Builds a relative URL preserving existing query params, applying updates,
 * and omitting entries that are empty or match their default values.
 */
export function buildUrlWithParams(
  pathname: string,
  currentParams: URLSearchParams | { toString(): string } | string | null | undefined,
  updates: Record<string, string | number | boolean | null | undefined>,
  defaults: Record<string, string | number | boolean> = {},
): string {
  const next = new URLSearchParams(
    typeof currentParams === "string"
      ? currentParams
      : currentParams
        ? currentParams.toString()
        : "",
  );
  for (const [key, rawValue] of Object.entries(updates)) {
    if (rawValue === null || rawValue === undefined || rawValue === "") {
      next.delete(key);
      continue;
    }
    const defaultValue = defaults[key];
    if (defaultValue !== undefined && String(rawValue) === String(defaultValue)) {
      next.delete(key);
      continue;
    }
    next.set(key, String(rawValue));
  }
  const query = next.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/**
 * Accepts only same-origin relative paths matching one of the allowed route prefixes.
 */
export function safeInternalReturnTo(
  raw: string | null | undefined,
  allowedPrefixes: ReadonlyArray<string>,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (/[\r\n]/.test(trimmed)) return null;
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
  const matches = allowedPrefixes.some(
    (prefix) => pathOnly === prefix || pathOnly.startsWith(`${prefix}/`),
  );
  return matches ? trimmed : null;
}

/**
 * Persists the active paginated/filtered list URL in sessionStorage as a fallback
 * when navigating into detail views whose links do not carry an explicit returnTo.
 */
export function rememberListReturnUrl(scope: string, href: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`${STORAGE_PREFIX}${scope}`, href);
  } catch {
    /* Ignore storage quota or private browsing errors */
  }
}

export function readListReturnUrl(scope: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(`${STORAGE_PREFIX}${scope}`);
  } catch {
    return null;
  }
}

export function resolveBackHref({
  returnTo,
  storedUrl,
  fallback,
  allowedPrefixes,
}: {
  returnTo?: string | null | undefined;
  storedUrl?: string | null | undefined;
  fallback: string;
  allowedPrefixes: ReadonlyArray<string>;
}): string {
  return (
    safeInternalReturnTo(returnTo, allowedPrefixes) ??
    safeInternalReturnTo(storedUrl, allowedPrefixes) ??
    fallback
  );
}

/**
 * Updates the browser URL without requiring an App Router instance in test/SSR contexts.
 */
export function replaceBrowserUrl(nextHref: string): void {
  if (typeof window === "undefined") return;
  try {
    window.history.replaceState(null, "", nextHref);
  } catch {
    /* Ignore history replace errors */
  }
}
