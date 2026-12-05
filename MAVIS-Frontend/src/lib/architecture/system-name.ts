type SystemNameElement = {
  elementType?: string | undefined;
  kind?: string | undefined;
  name?: string | undefined;
  properties?: Record<string, unknown> | undefined;
};

const PLACEHOLDER_NAMES = new Set(["analyzed system", "system under analysis"]);

const TRAILING_SHA_RE = /-[0-9a-f]{7,40}$/i;

function meaningful(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || PLACEHOLDER_NAMES.has(trimmed.toLowerCase())) return undefined;
  return trimmed;
}

export function stripArchiveSuffixes(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .replace(/\.(zip|tar\.gz|tgz|git)$/i, "")
    .replace(TRAILING_SHA_RE, "")
    .trim();
  return meaningful(cleaned);
}

export function extractRepositoryName(repositoryUrl?: string | null): string | undefined {
  if (!repositoryUrl) return undefined;
  const cleaned = repositoryUrl
    .trim()
    .replace(/[#?].*$/, "")
    .replace(/\/+$/, "");
  if (!cleaned) return undefined;
  const lastSep = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf(":"));
  const slug = lastSep >= 0 ? cleaned.slice(lastSep + 1) : cleaned;
  return stripArchiveSuffixes(slug);
}

export function resolveSystemName(input: {
  elements?: SystemNameElement[] | undefined;
  modelSystemName?: string | null | undefined;
  repositoryUrl?: string | null | undefined;
  explicitSystemName?: string | null | undefined;
  fallback?: string | undefined;
}): string {
  const elements = input.elements ?? [];

  // 1. Confirmed Context Review or explicit SYSTEM element name.
  for (const el of elements) {
    const kind = (el.elementType ?? el.kind ?? "").toUpperCase();
    if (kind === "SYSTEM") {
      const name = meaningful(el.name);
      if (name) return name;
    }
  }
  for (const el of elements) {
    const review = el.properties?.["contextReview"];
    if (review && typeof review === "object") {
      const name = meaningful((review as Record<string, unknown>)["systemName"]);
      if (name) return name;
    }
  }

  // 2. Repository / archive / manifest metadata on model or elements.
  const fromModel = meaningful(input.modelSystemName);
  if (fromModel) return fromModel;

  const fromRepoUrl = extractRepositoryName(input.repositoryUrl);
  if (fromRepoUrl) return fromRepoUrl;

  for (const el of elements) {
    const fromRoot = stripArchiveSuffixes(
      typeof el.properties?.["snapshotRootName"] === "string"
        ? (el.properties["snapshotRootName"] as string)
        : undefined,
    );
    if (fromRoot) return fromRoot;
  }
  for (const el of elements) {
    const fromManifest = meaningful(el.properties?.["manifestSystemName"]);
    if (fromManifest) return fromManifest;
  }

  // 3. Explicit caller systemName (e.g., workspace/project override or test fixture option).
  const explicit = meaningful(input.explicitSystemName);
  if (explicit) return explicit;

  // 4. Default fallback.
  return input.fallback ?? "Analyzed system";
}
