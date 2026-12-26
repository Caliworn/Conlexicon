// Shared keyboard/menu coordinates and the untitled caption in the template editor.
import { aText } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";

export const MorphologyView = (() => {
  function morphologyTableTitleHtml(table) {
    return table.title
      ? escapeHtml(table.title)
      : `<span class="morphology-untitled">${escapeHtml(aText("未命名表格", "Untitled table"))}</span>`;
  }

  function morphologyMenuPosition(event, anchor) {
    if (event && (event.clientX || event.clientY)) {
      return { clientX: event.clientX, clientY: event.clientY };
    }
    const rect = anchor.getBoundingClientRect();
    return { clientX: rect.left, clientY: rect.bottom + 4 };
  }

  function isMorphologyMenuKey(event) {
    return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
  }

  return {
    menuPosition: morphologyMenuPosition,
    isMenuKey: isMorphologyMenuKey,
    tableTitleHtml: morphologyTableTitleHtml,
  };
})();
