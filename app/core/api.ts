// The JSON API client and the messages for its errors.
import { aText, formatText, t } from "./i18n.ts";
import { appConfirm, showToast } from "./dialogs.ts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import type { ApiEndpoint, ApiRequest, ApiResponse, ReportEndpoint } from "../../lib/api-contract.mts";

// A read is owned by a session or page. A stalled transport must not
// leave an otherwise retryable list or report permanently in progress.
export function readDeadline(owner?: AbortSignal) {
  const timeout = AbortSignal.timeout(30_000);
  return owner ? AbortSignal.any([owner, timeout]) : timeout;
}

// Only reports vary their result type with the body. Keep excess property
// checks for ordinary requests and infer the endpoint from the first argument.
type RequestBody<K extends ApiEndpoint> = ApiRequest<K>["body"];
type RequestOptions<K extends ApiEndpoint, B> = (
  K extends ReportEndpoint ? Omit<ApiRequest<K>, "body"> & { body: B } : ApiRequest<K>
) & {
  keepalive?: boolean;
  signal?: AbortSignal;
};

// Expose the exact serialized body for keepalive accounting. A form can
// also publish its pending save before dispatching the prepared request.
export function prepareRequest<K extends ApiEndpoint, const B extends RequestBody<NoInfer<K>> = RequestBody<K>>(
  endpoint: K, options: RequestOptions<NoInfer<K>, B>,
) {
  const [method, pattern] = endpoint.split(" ");
  const params: Record<string, string> = options.params;
  const path = pattern.replace(/:([^/]+)/g, (_, key: string) => encodeURIComponent(params[key]));
  const query = options.query && new URLSearchParams(options.query).toString();
  const url = query ? `${path}?${query}` : path;
  const { signal, keepalive } = options;
  const body = JSON.stringify(options.body);
  return {
    path: url,
    // A GET contributes zero bytes. Keep its fetch body undefined.
    payload: body ?? "",
    // Keep dispatch synchronous. A refusal thrown before fetch returns a promise
    // must reach the exit handler before it decides whether to prompt.
    send: (keep = keepalive) => fetch(url, {
      method, body, signal, keepalive: keep, headers: { "Content-Type": "application/json" },
    }).then(readResponse) as Promise<ApiResponse<K, B>>,
  } as const;
}

export function request<K extends ApiEndpoint, const B extends RequestBody<NoInfer<K>> = RequestBody<K>>(
  endpoint: K, options: RequestOptions<NoInfer<K>, B>,
): Promise<ApiResponse<K, B>> {
  return prepareRequest<K, B>(endpoint, options).send();
}

function responseError(text: string): Record<string, unknown> {
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // Unmatched methods and paths return plain text. Keep it as the message.
    return { message: text };
  }
  return isPlainRecord(payload) && isPlainRecord(payload.error) ? payload.error : {};
}

async function readResponse(response: Response): Promise<unknown> {
  if (!response.ok) {
    const text = await response.text();
    const error = responseError(text);
    throw Object.assign(new Error(String(error.message || text || `HTTP ${response.status}`)), {
      status: response.status,
      code: error.code || "",
      details: error.details,
    });
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

// Only a 4xx to a single write proves that nothing was stored. A 5xx can follow
// the commit, when reading the saved row or building the response fails.
export function writeRefused(error: unknown): boolean {
  return error instanceof Error && "status" in error && typeof error.status === "number"
    && error.status >= 400 && error.status < 500;
}

function errorCode(error: unknown): string {
  return isPlainRecord(error) && typeof error.code === "string" ? error.code : "";
}

export function searchNormalizationValidationMessage(error?: unknown): string {
  const code = errorCode(error);
  if (["empty_canonical", "invalid_canonical"].includes(code)) {
    return t("searchNormalizationEmptyCanonical");
  }
  if (["empty_variants", "empty_variant", "invalid_variants", "invalid_variant"].includes(code)) {
    return t("searchNormalizationEmptyVariants");
  }
  if (code === "conflicting_variant") {
    return t("searchNormalizationConflictingVariant");
  }
  return t("searchNormalizationInvalidRule");
}

export const { apiErrorToastMessage, showApiErrorToast } = (() => {
  const API_ERROR_TOAST_KEYS: Record<string, string> = {
    request_body_too_large: "apiErrorRequestBodyTooLarge",
    invalid_json_body: "apiErrorInvalidJsonBody",
    invalid_request_body: "apiErrorInvalidRequestBody",
    invalid_ui_language: "apiErrorInvalidUiLanguage",
    invalid_ui_theme: "apiErrorInvalidUiTheme",
    invalid_ui_skin: "apiErrorInvalidUiSkin",
    invalid_import_payload: "apiErrorInvalidImportPayload",
    invalid_dictionary_id: "apiErrorInvalidDictionaryId",
    dictionary_not_found: "apiErrorDictionaryNotFound",
    dictionary_id_exists: "apiErrorDictionaryIdExists",
    dictionary_file_conflict: "apiErrorDictionaryFileConflict",
    duplicate_entity_ids: "apiErrorDuplicateEntityIds",
    duplicate_entity_ids_scoped: "apiErrorDuplicateEntityIdsScoped",
    invalid_entry_payload: "apiErrorInvalidEntryPayload",
    invalid_source_reference: "apiErrorInvalidEntryPayload",
    invalid_source_target: "apiErrorEntryNotFound",
    duplicate_source_target: "duplicateSourceTarget",
    self_source_reference: "selfSourceReference",
    source_binding_conflict: "sourceBindingConflict",
    invalid_source_binding: "apiErrorInvalidEntryPayload",
    invalid_tag_registry: "apiErrorInvalidTagRegistry",
    invalid_entry_updates_payload: "apiErrorInvalidEntryUpdatesPayload",
    entry_not_found: "apiErrorEntryNotFound",
    invalid_settings_payload: "apiErrorInvalidSettingsPayload",
    invalid_docs_payload: "apiErrorInvalidDocsPayload",
    invalid_corpus_payload: "apiErrorInvalidCorpusPayload",
    invalid_corpus_query: "apiErrorInvalidCorpusQuery",
    corpus_item_not_found: "apiErrorCorpusItemNotFound",
    corpus_item_linked: "apiErrorCorpusItemLinked",
    corpus_link_not_found: "apiErrorCorpusLinkNotFound",
    invalid_corpus_move: "apiErrorInvalidCorpusMove",
    invalid_corpus_group_rename: "apiErrorInvalidCorpusGroupRename",
    corpus_group_not_found: "apiErrorCorpusGroupNotFound",
    corpus_group_rename_conflict: "apiErrorCorpusGroupRenameConflict",
    invalid_example_reference: "apiErrorInvalidExampleReference",
    invalid_morphology_payload: "apiErrorInvalidMorphologyPayload",
    invalid_entry_morphology: "apiErrorInvalidEntryMorphology",
    invalid_morphology_slot: "apiErrorInvalidMorphologySlot",
    invalid_morphology_match_rule: "apiErrorInvalidMorphologyMatchRule",
    invalid_morphology_shape: "apiErrorInvalidMorphologyShape",
    invalid_morphology_inheritance: "apiErrorInvalidMorphologyInheritance",
    morphology_coordinates_changed: "apiErrorMorphologyCoordinatesChanged",
    invalid_morphology_cell: "apiErrorInvalidMorphologyCell",
    invalid_morphology_override: "apiErrorInvalidMorphologyOverride",
    morphology_references_in_use: "apiErrorMorphologyReferencesInUse",
    morphology_table_has_children: "apiErrorMorphologyTableHasChildren",
    incompatible_sqlite_schema: "apiErrorIncompatibleSqliteSchema",
    invalid_ipa_settings_payload: "apiErrorInvalidIpaSettingsPayload",
    unsupported_entry_patch_fields: "apiErrorUnsupportedEntryPatchFields",
    entry_patch_tags_invalid: "apiErrorEntryPatchTagsInvalid",
    entry_patch_pronunciation_invalid: "apiErrorEntryPatchPronunciationInvalid",
    system_file_permission: "apiErrorSystemFilePermission",
    system_disk_full: "apiErrorSystemDiskFull",
    system_file_busy: "apiErrorSystemFileBusy",
    system_file_missing: "apiErrorSystemFileMissing",
    system_json_parse: "apiErrorSystemJsonParse",
    unknown_error: "apiErrorUnknown",
  };

  function apiErrorToastMessage(error: unknown, fallbackKey = "saveFailed", separator = aText("：", ": ")): string {
    const code = errorCode(error);
    // The server reports the same rule error codes as the settings form check.
    if (code === "invalid_search_normalization_rule") {
      const details = isPlainRecord(error) ? error.details : undefined;
      const first: unknown = isPlainRecord(details) && Array.isArray(details.errors) ? details.errors[0] : undefined;
      return `${t(fallbackKey)}${separator}${searchNormalizationValidationMessage(first)}`;
    }
    const key = API_ERROR_TOAST_KEYS[code] || (error instanceof TypeError ? "apiErrorNetwork" : "");
    const detail = key ? t(key) : "";
    if (!detail) {
      return t(fallbackKey);
    }
    return `${t(fallbackKey)}${separator}${detail}`;
  }

  function showApiErrorToast(error: unknown, fallbackKey = "saveFailed") {
    if (showDuplicateEntityIdError(error)) {
      console.error(error);
      return;
    }
    showToast(apiErrorToastMessage(error, fallbackKey));
    console.error(error);
  }

  function duplicateEntityTypeLabel(type: unknown): string {
    const keys: Record<string, string> = {
      entry: "entryEntity",
      definition: "definitionEntity",
      morphologyTemplateGroup: "morphologyTemplateGroupEntity",
      morphologyTemplateTable: "morphologyTemplateTableEntity",
      morphologySlot: "morphologySlotEntity",
      morphologyRow: "morphologyRowEntity",
      morphologyColumn: "morphologyColumnEntity",
      corpusItem: "corpusItem",
    };
    return typeof type === "string" && keys[type] ? t(keys[type]) : String(type || "");
  }

  function showDuplicateEntityIdError(error: unknown) {
    if (!["duplicate_entity_ids", "duplicate_entity_ids_scoped"].includes(errorCode(error))) {
      return false;
    }
    const info = isPlainRecord(error) ? error.details : undefined;
    if (!isPlainRecord(info) || !Array.isArray(info.duplicates) || !info.duplicates.length) {
      return false;
    }
    const duplicates: readonly unknown[] = info.duplicates;
    const details = duplicates.filter(isPlainRecord).map((duplicate) => {
      const names: readonly unknown[] = Array.isArray(duplicate.types) ? duplicate.types : [];
      const types = [...new Set(names.map(duplicateEntityTypeLabel).filter(Boolean))].join(", ");
      return types ? `${duplicate.id} (${types})` : String(duplicate.id || "");
    }).filter(Boolean).join("\n");
    appConfirm(formatText("duplicateEntityIdsMessage", { details }), {
      title: t("duplicateEntityIdsTitle"),
      alert: true,
    });
    return true;
  }

  return { apiErrorToastMessage, showApiErrorToast };
})();
