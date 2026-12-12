// The JSON API client and the messages for its errors.
import { formatText, t } from "./i18n.js";
import { appConfirm, showToast } from "./dialogs.js";

export async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  if (!response.ok) {
    const text = await response.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch (error) {
      payload = null;
    }
    const apiError = new Error(payload?.error?.message || text || `HTTP ${response.status}`);
    apiError.status = response.status;
    apiError.code = payload?.error?.code || "";
    apiError.details = payload?.error?.details;
    throw apiError;
  }

  if (response.status === 204) {
    return null;
  }

  return response.json();
}

export function searchNormalizationValidationMessage(error = {}) {
  if (["empty_canonical", "invalid_canonical"].includes(error.code)) {
    return t("searchNormalizationEmptyCanonical");
  }
  if (["empty_variants", "empty_variant", "invalid_variants", "invalid_variant"].includes(error.code)) {
    return t("searchNormalizationEmptyVariants");
  }
  if (error.code === "conflicting_variant") {
    return t("searchNormalizationConflictingVariant");
  }
  return t("searchNormalizationInvalidRule");
}

export const { apiErrorToastMessage, showApiErrorToast } = (() => {
  const API_ERROR_TOAST_KEYS = {
    request_body_too_large: "apiErrorRequestBodyTooLarge",
    invalid_json_body: "apiErrorInvalidJsonBody",
    invalid_ui_language: "apiErrorInvalidUiLanguage",
    invalid_ui_theme: "apiErrorInvalidUiTheme",
    invalid_ui_skin: "apiErrorInvalidUiSkin",
    invalid_import_payload: "apiErrorInvalidImportPayload",
    invalid_dictionary_id: "apiErrorInvalidDictionaryId",
    dictionary_not_found: "apiErrorDictionaryNotFound",
    dictionary_id_exists: "apiErrorDictionaryIdExists",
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

  function apiErrorToastMessage(error, fallbackKey = "saveFailed") {
    // The server reports the same rule error codes as the settings form check.
    if (error?.code === "invalid_search_normalization_rule") {
      return `${t(fallbackKey)}：${searchNormalizationValidationMessage(error.details?.errors?.[0])}`;
    }
    const key = API_ERROR_TOAST_KEYS[error?.code] || (error instanceof TypeError ? "apiErrorNetwork" : "");
    const detail = key ? t(key) : "";
    if (!detail) {
      return t(fallbackKey);
    }
    return `${t(fallbackKey)}：${detail}`;
  }

  function showApiErrorToast(error, fallbackKey = "saveFailed") {
    if (showDuplicateEntityIdError(error)) {
      console.error(error);
      return;
    }
    showToast(apiErrorToastMessage(error, fallbackKey));
    console.error(error);
  }

  function duplicateEntityTypeLabel(type) {
    const keys = {
      entry: "entryEntity",
      definition: "definitionEntity",
      morphologyTemplateGroup: "morphologyTemplateGroupEntity",
      morphologyTemplateTable: "morphologyTemplateTableEntity",
      morphologySlot: "morphologySlotEntity",
      morphologyRow: "morphologyRowEntity",
      morphologyColumn: "morphologyColumnEntity",
      corpusItem: "corpusItem",
    };
    return keys[type] ? t(keys[type]) : String(type || "");
  }

  function showDuplicateEntityIdError(error) {
    if (!["duplicate_entity_ids", "duplicate_entity_ids_scoped"].includes(error?.code)) {
      return false;
    }
    const duplicates = Array.isArray(error?.details?.duplicates) ? error.details.duplicates : [];
    if (!duplicates.length) {
      return false;
    }
    const details = duplicates.map((duplicate) => {
      const types = [...new Set((duplicate.types || []).map(duplicateEntityTypeLabel).filter(Boolean))].join(", ");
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
