import { isPlainRecord } from "../../lib/plain-record.mts";

// Compare saved configuration and view signatures without relying on the
// order of object keys. Array order is meaningful for rules and registries.
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (isPlainRecord(value)) {
    return "{" + Object.keys(value).sort()
      .map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}
