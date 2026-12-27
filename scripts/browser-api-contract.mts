import assert from "node:assert/strict";
import { request } from "../app/core/api.ts";
import { record, required } from "./test-assertions.mts";

// Negative cases must still exercise the browser client's serializer,
// escaping and response parser. No typed success can be read from them.
export const invalidRequest = request as (
  endpoint: string, input: { params: Record<string, string>; body?: unknown },
) => Promise<unknown>;

// Only supply the origin that browsers supply for a relative fetch.
export function observeClient(port: number) {
  const fetch = globalThis.fetch;
  const calls: { path: string; init: RequestInit; status: number }[] = [];
  globalThis.fetch = async (path, init) => {
    assert.ok(typeof path === "string" && init);
    const response = await fetch(new URL(path, `http://127.0.0.1:${port}`), init);
    calls.push({ path, init, status: response.status });
    return response;
  };
  const last = () => required(calls.at(-1), "Expected an HTTP request");
  function body() {
    const { body } = last().init;
    assert.ok(typeof body === "string");
    return record(JSON.parse(body));
  }
  return { fetch, last, body };
}
