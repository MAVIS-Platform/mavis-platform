import type { ArchitecturalModel } from "@/types/domain";

/**
 * Lecturer-authored execution paths.  They deliberately reference immutable
 * analyzer node IDs; neither a source snapshot nor its analysed edges are
 * changed when a scenario is saved.
 */
export type TeachingScenarioRelationship = {
  id: string;
  from: string;
  to: string;
  label: string;
  order: number;
};

export type TeachingScenario = {
  version: 1;
  title: string;
  relationships: TeachingScenarioRelationship[];
  layout: Record<string, { x: number; y: number }>;
};

export const TEACHING_SCENARIO_VIEW = "teaching-scenario";

export function emptyTeachingScenario(): TeachingScenario {
  return { version: 1, title: "Teaching scenario", relationships: [], layout: {} };
}

export function parseTeachingScenario(xml: string | null | undefined): TeachingScenario {
  if (!xml || typeof DOMParser === "undefined") return emptyTeachingScenario();
  try {
    const document = new DOMParser().parseFromString(xml, "text/xml");
    const raw = document.querySelector("mavisTeachingScenario")?.textContent;
    if (!raw) return emptyTeachingScenario();
    const parsed = JSON.parse(raw) as Partial<TeachingScenario>;
    if (parsed.version !== 1 || !Array.isArray(parsed.relationships))
      return emptyTeachingScenario();
    return {
      version: 1,
      title:
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title
          : "Teaching scenario",
      relationships: parsed.relationships
        .filter((item): item is TeachingScenarioRelationship =>
          Boolean(
            item &&
            typeof item.id === "string" &&
            typeof item.from === "string" &&
            typeof item.to === "string" &&
            typeof item.label === "string" &&
            typeof item.order === "number",
          ),
        )
        .sort((a, b) => a.order - b.order),
      layout:
        parsed.layout && typeof parsed.layout === "object"
          ? Object.fromEntries(
              Object.entries(parsed.layout).filter(
                ([, point]) =>
                  point &&
                  typeof point === "object" &&
                  Number.isFinite((point as { x?: unknown }).x) &&
                  Number.isFinite((point as { y?: unknown }).y),
              ),
            ) as Record<string, { x: number; y: number }>
          : {},
    };
  } catch {
    return emptyTeachingScenario();
  }
}

export function serializeTeachingScenario(scenario: TeachingScenario): string {
  const payload = JSON.stringify(scenario).replace(/]]>/g, "]]\\u003e");
  return `<?xml version="1.0" encoding="UTF-8"?><mxfile host="MAVIS"><diagram id="${TEACHING_SCENARIO_VIEW}" name="Teaching scenario"><mxGraphModel><root/><mavisTeachingScenario><![CDATA[${payload}]]></mavisTeachingScenario></mxGraphModel></diagram></mxfile>`;
}

export function scenarioModel(
  model: ArchitecturalModel,
  scenario: TeachingScenario,
): ArchitecturalModel {
  const elementIds = new Set(model.elements.map((element) => element.id));
  return {
    ...model,
    edges: scenario.relationships
      .filter(
        (relationship) => elementIds.has(relationship.from) && elementIds.has(relationship.to),
      )
      .map((relationship) => ({
        id: `teaching:${relationship.id}`,
        from: relationship.from,
        to: relationship.to,
        protocol: "TEACHING_SCENARIO",
        evidence: [],
        uncertain: false,
        originLayer: "TEACHING_SCENARIO",
        properties: { label: relationship.label, order: relationship.order },
      })),
  };
}

/** Adds the saved teaching path to a render model without changing the source model. */
export function withTeachingScenario(
  model: ArchitecturalModel,
  scenario: TeachingScenario,
): ArchitecturalModel {
  const teachingEdges = scenarioModel(model, scenario).edges;
  return { ...model, edges: [...model.edges, ...teachingEdges] };
}
