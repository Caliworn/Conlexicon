// Parts the analysis and quality pages share: cards, the link that opens tags on the tags page, and
// a registry that lets a rendered control carry an entry or entry-list filter action
// (docs/APP_SHELL_SPEC.md 5.3).
import { aText, t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";

export const ReportView = (() => {
  function card(title, body, options = {}) {
    const destination = options.destinationPage
      ? `<button type="button" class="analysis-card-navigation" data-control-tone="neutral" data-analysis-destination-page="${escapeHtml(options.destinationPage)}"${options.destinationSubpage ? ` data-analysis-destination-subpage="${escapeHtml(options.destinationSubpage)}"` : ""}><span>${escapeHtml(aText("详情", "Details"))}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg></button>`
      : "";
    const className = ["analysis-card", options.className].filter(Boolean).join(" ");
    return `<article class="${escapeHtml(className)}" data-surface="content-shell"><header class="analysis-card-header"><h3>${escapeHtml(title)}</h3>${destination}${options.actions || ""}</header>${body}</article>`;
  }

  function tagManagerLink(tags, className) {
    return `<button type="button" class="${className}" data-tag-manager-tags="${escapeHtml(JSON.stringify(tags))}" data-app-tooltip="always" aria-label="${escapeHtml(t("tagManagerViewInManager"))}"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4Z"></path><circle cx="7.5" cy="7.5" r="1"></circle></svg></button>`;
  }

  function entryAction(entryId) {
    return entryId ? { type: "entry", entryId } : null;
  }

  // An action is an entry ID, { type: "entry", entryId } or an active-filter action. Entry
  // actions travel in data-entry-id; filter actions are kept here until the next render clears
  // them, and the control carries data-active-filter-id.
  function createActionRegistry() {
    const filters = new Map();
    let counter = 0;
    return {
      clear() {
        filters.clear();
        counter = 0;
      },
      attributes(action) {
        const normalized = typeof action === "string" ? entryAction(action) : action;
        if (!normalized) {
          return "";
        }
        if (normalized.type === "entry" && normalized.entryId) {
          return ` data-entry-id="${escapeHtml(normalized.entryId)}"`;
        }
        if (normalized.type === "active-filter" && normalized.variants?.length) {
          const id = `filter-${counter += 1}`;
          filters.set(id, normalized);
          return ` data-active-filter-id="${escapeHtml(id)}"`;
        }
        return "";
      },
      get: (id) => filters.get(id),
    };
  }

  return { card, tagManagerLink, entryAction, createActionRegistry };
})();
