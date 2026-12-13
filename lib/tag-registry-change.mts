// One change to a dictionary's tag registry (docs/API_CONTRACT.md, tag registry): the request
// body is checked here, then applied to the registry. The tag model and the error helper are
// still CommonJS, so they are imported whole (docs/TYPESCRIPT_PLAN.md 2.4).
import apiErrorModule from "./api-error.js";
import tagModel from "./tag-model.js";
import type { TagRegistryChange } from "./api-contract.mts";

const { apiError } = apiErrorModule;
const { TAG_COLORS, normalizeTagDisplayLabel, tagHasSeparator } = tagModel;

// A registry row as the dictionary keeps it, in rank order.
export interface TagRegistryEntry {
  tag: string;
  partOfSpeech: boolean;
  displayLabel: string;
  color: string;
}

function invalidChange() {
  return apiError("Invalid tag registry change", 400, "invalid_tag_registry_change");
}

// The request body as the client sent it. Fields the operation does not use are dropped.
// Only the shape is checked here; whether the tags exist is up to applyTagRegistryChange().
export function parseTagRegistryChange(body: unknown): TagRegistryChange {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw invalidChange();
  }
  const { op, tag, partOfSpeech, before, displayLabel, color } = body as Record<string, unknown>;
  if (typeof tag !== "string") {
    throw invalidChange();
  }
  switch (op) {
    case "add":
      if (typeof partOfSpeech !== "boolean") throw invalidChange();
      return { op, tag, partOfSpeech };
    case "move":
      if (typeof partOfSpeech !== "boolean" || (before !== null && typeof before !== "string")) {
        throw invalidChange();
      }
      return { op, tag, partOfSpeech, before };
    case "update":
      if ((displayLabel !== undefined && typeof displayLabel !== "string")
        || (color !== undefined && (typeof color !== "string" || (color !== "" && !TAG_COLORS.includes(color))))) {
        throw invalidChange();
      }
      if (typeof displayLabel === "string") {
        return color === undefined ? { op, tag, displayLabel } : { op, tag, displayLabel, color };
      }
      if (typeof color === "string") return { op, tag, color };
      throw invalidChange();
    case "delete":
      return { op, tag };
    default:
      throw invalidChange();
  }
}

function requireRow(registry: readonly TagRegistryEntry[], tag: string) {
  const row = registry.find((item) => item.tag === tag);
  if (!row) {
    throw apiError("Tag not found", 404, "tag_registry_tag_not_found");
  }
  return row;
}

function inZoneOrder(partRows: TagRegistryEntry[], generalRows: TagRegistryEntry[]) {
  return [...partRows, ...generalRows];
}

// Returns the whole registry after one change. `tagEntryCount(tag)` counts the entries using a
// tag; the caller reads it inside the write transaction.
export function applyTagRegistryChange(
  registry: readonly TagRegistryEntry[],
  change: TagRegistryChange,
  tagEntryCount: (tag: string) => number,
): TagRegistryEntry[] {
  switch (change.op) {
    case "add": {
      const value = change.tag.trim();
      if (!value || tagHasSeparator(value)) {
        throw apiError("Invalid tag", 400, "tag_registry_invalid_tag");
      }
      if (registry.some((row) => row.tag === value)) {
        throw apiError("Tag already exists", 409, "tag_registry_tag_exists");
      }
      const row = { tag: value, partOfSpeech: change.partOfSpeech, displayLabel: "", color: "" };
      return inZoneOrder(
        [...registry.filter((item) => item.partOfSpeech), ...(change.partOfSpeech ? [row] : [])],
        [...registry.filter((item) => !item.partOfSpeech), ...(change.partOfSpeech ? [] : [row])],
      );
    }
    case "move": {
      const row = requireRow(registry, change.tag);
      const others = registry.filter((item) => item !== row);
      const zone = others.filter((item) => item.partOfSpeech === change.partOfSpeech);
      const position = change.before === null ? zone.length : zone.findIndex((item) => item.tag === change.before);
      if (position < 0) {
        throw apiError("Anchor tag is not in the target zone", 404, "tag_registry_anchor_not_found");
      }
      zone.splice(position, 0, { ...row, partOfSpeech: change.partOfSpeech });
      const otherZone = others.filter((item) => item.partOfSpeech !== change.partOfSpeech);
      return change.partOfSpeech ? inZoneOrder(zone, otherZone) : inZoneOrder(otherZone, zone);
    }
    case "update": {
      const row = requireRow(registry, change.tag);
      const next = {
        ...row,
        ...(change.displayLabel !== undefined ? { displayLabel: normalizeTagDisplayLabel(change.tag, change.displayLabel) } : {}),
        ...(change.color !== undefined ? { color: change.color } : {}),
      };
      return registry.map((item) => (item === row ? next : item));
    }
    case "delete": {
      const row = requireRow(registry, change.tag);
      const entryCount = tagEntryCount(change.tag);
      if (entryCount > 0) {
        throw apiError("Tag is in use", 409, "tag_registry_tag_in_use", { entryCount });
      }
      return registry.filter((item) => item !== row);
    }
  }
}
