// The parts of a tag registry change that come before and after the repository writes it: the
// new registry and what else the write has to do, and the response. The repository keeps the
// transaction, the counts and the query caches (docs/SQLITE_BACKEND_SPEC.md).
import { applyTagRegistryChange, parseTagRegistryChange } from "./tag-registry-change.mts";
import type { TagRegistryEntry } from "./tag-registry-change.mts";
import type { TagRegistryChangeResponse, TagUsageRow } from "./api-contract.mts";

export interface TagRegistryWrite {
  registry: TagRegistryEntry[];
  // A changed display name is also search text: the entries using the tag are rewritten.
  relabeled: { tag: string; displayLabel: string } | null;
  // Colors only change how the app draws a tag, so a color change leaves query sessions alone.
  invalidatesQueries: boolean;
}

// body: the request body as received. tagEntryCount(tag) counts the entries using a tag.
export function planTagRegistryWrite(
  registry: readonly TagRegistryEntry[],
  body: unknown,
  tagEntryCount: (tag: string) => number,
): TagRegistryWrite {
  const change = parseTagRegistryChange(body);
  const next = applyTagRegistryChange(registry, change, tagEntryCount);
  let relabeled = null;
  if (change.op === "update") {
    // The change found the row, or it would have thrown.
    const before = registry.find((row) => row.tag === change.tag)!;
    const after = next.find((row) => row.tag === change.tag)!;
    if (before.displayLabel !== after.displayLabel) {
      relabeled = { tag: change.tag, displayLabel: after.displayLabel };
    }
  }
  return { registry: next, relabeled, invalidatesQueries: change.op !== "update" || relabeled !== null };
}

// updatedAt: the time the write stamped on the dictionary. tagRegistry: the written registry's
// rows with their usage counts.
export function tagRegistryChangeResponse(id: string, updatedAt: string, tagRegistry: TagUsageRow[]): TagRegistryChangeResponse {
  return { id, updatedAt, tagRegistry };
}
