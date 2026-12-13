// Saved settings and request bodies reach the shared models as unknown JSON; this narrows a value
// to an object that is not an array before its fields are read.
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
