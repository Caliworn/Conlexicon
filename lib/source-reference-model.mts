export interface SourceReference {
  entryId: string;
  text: string;
}

// Normalizes the source references of an entry's etymology as they come from import, legacy
// conversion or a save, so the input is checked here.
export function normalizeSourceReferences(
  sources: unknown = [],
  { allowDuplicateTargets = false }: { allowDuplicateTargets?: boolean } = {},
): SourceReference[] {
  if (!Array.isArray(sources)) throw new TypeError("Source references must be an array");
  const targets = new Set<string>();
  return orderSourceReferences(sources.map((source: unknown) => {
    if (!source || typeof source !== "object" || Array.isArray(source)
      || !("text" in source) || typeof source.text !== "string"
      || !("entryId" in source) || typeof source.entryId !== "string") {
      throw new TypeError("A source reference requires string entryId and text fields");
    }
    const reference = { entryId: source.entryId.trim(), text: source.text.trim() };
    if (!reference.entryId && !reference.text) throw new TypeError("Empty source reference");
    if (!allowDuplicateTargets && reference.entryId && targets.has(reference.entryId)) {
      throw Object.assign(new TypeError("Duplicate source target"), { code: "duplicate_source_target" });
    }
    if (reference.entryId) targets.add(reference.entryId);
    return reference;
  }));
}

export function orderSourceReferences<T extends { entryId: string }>(sources: readonly T[] = []): T[] {
  return [...sources.filter((source) => source.entryId), ...sources.filter((source) => !source.entryId)];
}
