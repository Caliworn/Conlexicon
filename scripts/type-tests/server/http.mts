import type { IncomingMessage, ServerResponse } from "node:http";
import { apiError, apiErrorResponse } from "../../../lib/api-error.mts";
import { assertHttpAccess } from "../../../lib/http-access.mts";
import { readRequestBody, REQUEST_BODY_LIMITS, sendJson } from "../../../lib/http-utils.mts";

export async function checkHttp(request: IncomingMessage, response: ServerResponse, url: URL, port: number) {
  assertHttpAccess(request, url, { port, lanAddresses: [] });
  const body = await readRequestBody(request, { maxBytes: REQUEST_BODY_LIMITS.module });
  // @ts-expect-error Raw JSON has no trusted fields until the endpoint checks it.
  body.settings;
  // @ts-expect-error Request budgets are byte counts.
  await readRequestBody(request, { maxBytes: "5" });
  const failure = apiError("Invalid input", 400, "invalid_request_body", body);
  const { status, body: payload } = apiErrorResponse(failure);
  // @ts-expect-error An error code is not an HTTP status.
  sendJson(response, payload.error.code, payload);
  sendJson(response, status, payload);
}
