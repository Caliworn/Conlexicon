import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { apiError } from "./api-error.mts";

const MEBIBYTE = 1024 * 1024;
export const REQUEST_BODY_LIMITS = Object.freeze({
  default: 5 * MEBIBYTE,
  module: 32 * MEBIBYTE,
  import: 64 * MEBIBYTE,
});

function requestBodyTooLarge(limitBytes: number) {
  return apiError(
    "Request body too large",
    413,
    "request_body_too_large",
    { limitBytes },
  );
}

type RequestStream = Pick<IncomingMessage, "headers"> & AsyncIterable<string | Uint8Array>;

// The router and domain parsers narrow the JSON after applying the byte limit.
export async function readRequestBody(request: RequestStream, options: { maxBytes?: number } = {}): Promise<unknown> {
  const maxBytes = options.maxBytes ?? REQUEST_BODY_LIMITS.default;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new TypeError("readRequestBody maxBytes must be a positive safe integer");
  }

  const declaredLength = Number(request.headers?.["content-length"]);
  if (Number.isSafeInteger(declaredLength) && declaredLength >= 0 && declaredLength > maxBytes) {
    throw requestBodyTooLarge(maxBytes);
  }

  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      throw requestBodyTooLarge(maxBytes);
    }
    chunks.push(buffer);
  }

  if (!chunks.length) {
    return {};
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    throw apiError(error instanceof Error && error.message || "Invalid JSON body", 400, "invalid_json_body");
  }
}

export function sendJson(response: ServerResponse, status: number, value: unknown, headers: OutgoingHttpHeaders = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...headers,
  });
  response.end(JSON.stringify(value, null, 2));
}

export function sendText(response: ServerResponse, status: number, value: string) {
  response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  response.end(value);
}

export function localDateStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
