import type { ListedEntry } from "../lib/api-contract.mts";
import type { ApiError } from "../lib/api-error.mts";
import assert from "node:assert/strict";
import { isPlainRecord } from "../lib/plain-record.mts";

// Keep a failed lookup visible at the point where a test needs its result.
export function required<T>(value: T | null | undefined, message = "Expected a value") {
  assert.ok(value != null, message);
  return value;
}

export function record(value: unknown) {
  assert.ok(isPlainRecord(value), "Expected an object");
  return value;
}

export function records(value: unknown) {
  assert.ok(Array.isArray(value), "Expected an array of objects");
  return value.map(record);
}

export function searchHits(entry: ListedEntry) {
  return required(entry.searchHits, "A search result must include its hits");
}

export function matchesError(expected: Partial<Pick<ApiError, "status" | "code" | "details">>) {
  return (error: unknown) => {
    assert.partialDeepStrictEqual({ ...record(error) }, expected);
    return true;
  };
}

// Deliberately corrupt a field of an otherwise valid object. A misspelled
// field must not turn a negative case into an unrelated extra-property test.
export function corrupt<T extends object>(object: T, key: keyof T, value: unknown) {
  assert.ok(Reflect.set(object, key, value));
}

// Remove a field only after confirming the complete receipt supplied it.
export function omitField<T extends object>(value: T, key: keyof T) {
  assert.ok(Object.hasOwn(value, key), `Missing fixture field: ${String(key)}`);
  assert.ok(Reflect.deleteProperty(value, key));
}
