import type { ArchitecturalModel } from "@/types/domain";

/**
 * Lecturer-owned presentation changes.  They deliberately refer to analyzer
 * element/relationship IDs but never mutate the analyzed ModelVersion itself.
 */
export type LecturerArchitectureOverrides = {
  version: 1;
  elements: Record<string, { name?: string; description?: string; hidden?: boolean }>;
  relationships: Record<string, {
    hidden?: boolean;
    from?: string;
    to?: string;
    label?: string;
    route?: Array<{ x: number; y: number }>;
  }>;
  createdRelationships?: ArchitecturalModel["edges"];
};

export const LECTURER_ARCHITECTURE_OVERRIDES_VIEW = "lecturer-overrides";

export const emptyLecturerArchitectureOverrides = (): LecturerArchitectureOverrides => ({
  version: 1,
  elements: {},
  relationships: {},
  createdRelationships: [],
});

export function parseLecturerArchitectureOverrides(
  xml: string | null | undefined,
): LecturerArchitectureOverrides {
  if (!xml || typeof DOMParser === "undefined") return emptyLecturerArchitectureOverrides();
  try {
    const document = new DOMParser().parseFromString(xml, "text/xml");
    const raw = document.querySelector("mavisOverrides")?.textContent;
    if (!raw) return emptyLecturerArchitectureOverrides();
    const parsed = JSON.parse(raw) as Partial<LecturerArchitectureOverrides>;
    if (parsed.version !== 1 || !parsed.elements || !parsed.relationships) {
      return emptyLecturerArchitectureOverrides();
    }
    return {
      version: 1,
      elements: parsed.elements,
      relationships: parsed.relationships,
      createdRelationships: Array.isArray(parsed.createdRelationships)
        ? parsed.createdRelationships
        : [],
    };
  } catch {
    return emptyLecturerArchitectureOverrides();
  }
}

export function serializeLecturerArchitectureOverrides(overrides: LecturerArchitectureOverrides) {
  const payload = JSON.stringify(overrides).replace(/]]>/g, "]]\\u003e");
  return `<?xml version="1.0" encoding="UTF-8"?><mxfile host="MAVIS"><diagram id="lecturer-overrides" name="Lecturer overrides"><mxGraphModel><root/><mavisOverrides><![CDATA[${payload}]]></mavisOverrides></mxGraphModel></diagram></mxfile>`;
}

export function applyLecturerArchitectureOverrides(
  model: ArchitecturalModel,
  overrides: LecturerArchitectureOverrides,
): ArchitecturalModel {
  const visibleElementIds = new Set(
    model.elements
      .filter((element) => !overrides.elements[element.id]?.hidden)
      .map((element) => element.id),
  );
  return {
    ...model,
    elements: model.elements
      .filter((element) => visibleElementIds.has(element.id))
      .map((element) => ({
        ...element,
        name: overrides.elements[element.id]?.name?.trim() || element.name,
        description: overrides.elements[element.id]?.description?.trim() || element.description,
      })),
    edges: [
      ...model.edges,
      ...(overrides.createdRelationships ?? []),
    ]
      .map((relationship) => {
        const override = overrides.relationships[relationship.id];
        if (!override) return relationship;
        return {
          ...relationship,
          ...(override.from ? { from: override.from } : {}),
          ...(override.to ? { to: override.to } : {}),
          ...(override.label !== undefined
            ? { properties: { ...(relationship.properties ?? {}), label: override.label } }
            : {}),
        };
      })
      .filter(
        (relationship) =>
          !overrides.relationships[relationship.id]?.hidden &&
          visibleElementIds.has(relationship.from) &&
          visibleElementIds.has(relationship.to),
      ),
  };
}
