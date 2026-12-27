export type TheorySourceModule = {
  id: string;
  title: string;
  position: number;
  items: TheorySourceItem[];
};

export type TheorySourceItem = {
  id: string;
  type: string;
  title: string;
  position: number;
  content?: Record<string, unknown> | null;
};

export type TheorySource = {
  id: string;
  moduleId: string;
  moduleTitle: string;
  modulePosition: number;
  title: string;
  position: number;
  body: string;
};

export function theorySourcesFromModules(modules: TheorySourceModule[]): TheorySource[] {
  return [...modules]
    .sort((left, right) => left.position - right.position)
    .flatMap((module) =>
      [...(module.items ?? [])]
        .filter((item) => item.type === "THEORY")
        .sort((left, right) => left.position - right.position)
        .map((item) => ({
          id: item.id,
          moduleId: module.id,
          moduleTitle: module.title,
          modulePosition: module.position,
          title: item.title,
          position: item.position,
          body:
            typeof item.content?.["body"] === "string" ? String(item.content["body"]).trim() : "",
        })),
    );
}

export function hasTheoryContent(source: TheorySource): boolean {
  return source.body.trim().length > 0;
}
