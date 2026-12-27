import { isPlainRecord } from "./plain-record.mts";

export interface ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
}

export function apiError(message: string, status = 500, code = "unknown_error", details?: unknown): ApiError {
  const error: ApiError = Object.assign(new Error(message), { status, code });
  if (details !== undefined) {
    error.details = details;
  }
  return error;
}

function systemErrorCode(error: unknown, code: unknown) {
  if (code === "EACCES" || code === "EPERM") {
    return "system_file_permission";
  }
  if (code === "ENOSPC") {
    return "system_disk_full";
  }
  if (code === "EBUSY") {
    return "system_file_busy";
  }
  if (code === "ENOENT") {
    return "system_file_missing";
  }
  if (error instanceof SyntaxError) {
    return "system_json_parse";
  }
  return "unknown_error";
}

export function apiErrorResponse(error: unknown) {
  const fields = isPlainRecord(error) ? error : {};
  const status = typeof fields.status === "number" && fields.status || 500;
  const raw = fields.code;
  const code = typeof raw === "string" && raw && (status < 500 || raw.startsWith("system_"))
    ? raw
    : status >= 500 ? systemErrorCode(error, raw) : "unknown_error";
  const body = {
    error: {
      code,
      message: typeof fields.message === "string" && fields.message || "Internal server error",
      ...(fields.details !== undefined ? { details: fields.details } : {}),
    },
  };
  return { status, body };
}
